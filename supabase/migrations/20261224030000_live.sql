-- Limits against abuse, and "something changed" signals for the kitchen and bar.

-- Customer orders allowed per 5 minutes. Staff orders are never limited.
alter table public.settings
  add column device_limit integer not null default 4 check (device_limit > 0),
  add column table_limit integer not null default 8 check (table_limit > 0),
  add column no_table_limit integer not null default 10 check (no_table_limit > 0),
  -- Random channel name, given only to signed-in staff screens.
  add column signal_topic text not null default replace(gen_random_uuid()::text, '-', '');

-- Fingerprint of what was ordered and where, to tell a retry from a changed cart.
alter table public.orders add column content_hash text;

-- Same as before, plus the fingerprint, and the limits right before the order is written.
create or replace function public.create_order(p_order jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_request uuid := (p_order ->> 'request_id')::uuid;
  v_customer boolean := p_order ->> 'source' = 'customer';
  v_place_type text := p_order ->> 'place_type';
  v_place_label text := p_order ->> 'place_label';
  v_table_id uuid;
  v_existing orders%rowtype;
  v_order orders%rowtype;
  v_item record;
  v_product record;
  v_option product_options%rowtype;
  v_has_options boolean;
  v_lines jsonb := '[]'::jsonb;
  v_unavailable jsonb := '[]'::jsonb;
  v_total bigint := 0;
  v_count integer := 0;
  v_alcohol boolean := false;
  v_day date := ((now() at time zone 'Europe/Sofia') - interval '6 hours')::date;
  v_no integer;
  v_limits settings%rowtype;
  v_hash text := md5((p_order - 'request_id' - 'device_id' - 'age_confirmed' - 'expected_total_cents')::text);
begin
  -- Repeats of one submission wait here, then find the order already created.
  perform pg_advisory_xact_lock(hashtextextended(v_request::text, 0));
  select * into v_existing from orders where request_id = v_request;
  if found and (v_existing.content_hash is distinct from v_hash
                or v_existing.created_at < now() - interval '30 minutes') then
    -- The earlier order did arrive, but this is not a mere retry: people must decide.
    return jsonb_build_object('ok', false, 'error', 'already_sent',
      'token', v_existing.public_token, 'order_no', v_existing.order_no);
  elsif found then
    return jsonb_build_object('ok', true, 'duplicate', true,
      'token', v_existing.public_token, 'order_no', v_existing.order_no);
  end if;

  if v_customer and not (select accepting_orders from settings) then
    return jsonb_build_object('ok', false, 'error', 'not_accepting');
  end if;

  if v_place_type = 'table' then
    select id, name into v_table_id, v_place_label
    from venue_tables where id = (p_order ->> 'table_id')::uuid and active;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'invalid_table');
    end if;
  end if;

  for v_item in
    select (i ->> 'product_id')::uuid as product_id, (i ->> 'option_id')::uuid as option_id,
           (i ->> 'quantity')::integer as quantity, nullif(btrim(i ->> 'note'), '') as note, n as line_no
    from jsonb_array_elements(p_order -> 'items') with ordinality as t (i, n)
  loop
    if v_item.quantity is null or v_item.quantity not between 1 and 20 then
      return jsonb_build_object('ok', false, 'error', 'invalid_quantity');
    end if;

    select p.* into v_product
    from products p join categories c on c.id = p.category_id
    where p.id = v_item.product_id and p.available and p.visible and c.visible;
    if not found then
      v_unavailable := v_unavailable || jsonb_build_object(
        'product_id', v_item.product_id, 'option_id', v_item.option_id);
      continue;
    end if;

    select exists (select 1 from product_options where product_id = v_product.id) into v_has_options;
    if v_has_options and v_item.option_id is null then
      return jsonb_build_object('ok', false, 'error', 'option_required', 'product_id', v_product.id);
    end if;

    v_option := null;
    if v_item.option_id is not null then
      select * into v_option from product_options
      where id = v_item.option_id and product_id = v_product.id and available;
      if not found then
        v_unavailable := v_unavailable || jsonb_build_object(
          'product_id', v_item.product_id, 'option_id', v_item.option_id);
        continue;
      end if;
      v_product.price_cents := v_option.price_cents;
    end if;

    v_count := v_count + v_item.quantity;
    v_total := v_total + v_product.price_cents::bigint * v_item.quantity;
    v_alcohol := v_alcohol or v_product.contains_alcohol;
    v_lines := v_lines || jsonb_build_object(
      'line_no', v_item.line_no, 'station', v_product.station, 'product_id', v_product.id,
      'name', v_product.name, 'amount', v_product.amount,
      'option_name', case when v_item.option_id is not null then v_option.name end,
      'unit_price_cents', v_product.price_cents, 'quantity', v_item.quantity, 'note', v_item.note);
  end loop;

  if jsonb_array_length(v_unavailable) > 0 then
    return jsonb_build_object('ok', false, 'error', 'unavailable', 'items', v_unavailable);
  end if;
  if v_count = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;
  if v_count > 50 then
    return jsonb_build_object('ok', false, 'error', 'too_many_items');
  end if;
  if v_customer and v_alcohol and not coalesce((p_order ->> 'age_confirmed')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'age_required');
  end if;
  if v_customer and v_total is distinct from (p_order ->> 'expected_total_cents')::bigint then
    return jsonb_build_object('ok', false, 'error', 'price_changed', 'total_cents', v_total);
  end if;

  if v_customer then
    -- One at a time, so simultaneous orders cannot all slip under a limit.
    perform pg_advisory_xact_lock(hashtextextended('customer-order-limits', 0));
    select * into v_limits from settings;
    if (select count(*) from orders
        where device_id = (p_order ->> 'device_id')::uuid and source = 'customer'
          and created_at > now() - interval '5 minutes') >= v_limits.device_limit
      or (v_place_type = 'table' and (select count(*) from orders
        where table_id = v_table_id and source = 'customer'
          and created_at > now() - interval '5 minutes') >= v_limits.table_limit)
      or (v_place_type <> 'table' and (select count(*) from orders
        where place_type <> 'table' and source = 'customer'
          and created_at > now() - interval '5 minutes') >= v_limits.no_table_limit)
    then
      return jsonb_build_object('ok', false, 'error', 'too_many_orders');
    end if;
  end if;

  insert into day_counters as d (business_day, last_no) values (v_day, 1)
  on conflict (business_day) do update set last_no = d.last_no + 1
  returning last_no into v_no;

  insert into orders (request_id, order_no, business_day, source, device_id, place_type,
                      table_id, place_label, customer_name, total_cents, age_confirmed, content_hash)
  values (v_request, v_no, v_day, p_order ->> 'source', (p_order ->> 'device_id')::uuid, v_place_type,
          v_table_id, v_place_label, p_order ->> 'customer_name', v_total,
          coalesce((p_order ->> 'age_confirmed')::boolean, false), v_hash)
  returning * into v_order;

  insert into order_parts (order_id, station)
  select distinct v_order.id, l ->> 'station' from jsonb_array_elements(v_lines) l;

  insert into order_items (order_id, station, product_id, line_no, name, amount, option_name,
                           unit_price_cents, quantity, note)
  select v_order.id, l.station, l.product_id, l.line_no, l.name, l.amount, l.option_name,
         l.unit_price_cents, l.quantity, l.note
  from jsonb_to_recordset(v_lines) as l (
    station text, product_id uuid, line_no integer, name text, amount text, option_name text,
    unit_price_cents integer, quantity integer, note text);

  return jsonb_build_object('ok', true, 'duplicate', false,
    'token', v_order.public_token, 'order_no', v_order.order_no);
end
$$;

-- ------------------------------------------------------------------ sign-in

create table public.login_attempts (
  id bigint generated always as identity primary key,
  address_hash text not null,
  created_at timestamptz not null default now()
);
create index login_attempts_idx on public.login_attempts (address_hash, created_at);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from public, anon, authenticated;
grant select, insert, delete on public.login_attempts to service_role;

-- Counts the attempt before the password is checked, so parallel guesses count too.
create function public.begin_login(p_address_hash text) returns boolean
language plpgsql set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_address_hash, 1));
  delete from login_attempts where created_at < now() - interval '15 minutes';
  if (select count(*) from login_attempts where address_hash = p_address_hash) >= 10 then
    return false;
  end if;
  insert into login_attempts (address_hash) values (p_address_hash);
  return true;
end
$$;

create function public.clear_login(p_address_hash text) returns void
language sql set search_path = public, pg_temp as $$
  delete from login_attempts where address_hash = p_address_hash
$$;

-- ------------------------------------------------------------------ signals

create function public.get_signal_topic() returns text
language sql stable set search_path = public, pg_temp as $$
  select signal_topic from settings
$$;

-- Carries no order data. The screens also check by themselves, so a failed
-- signal must never stop an order.
create function public.signal_orders_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if to_regnamespace('realtime') is not null then
    begin
      perform realtime.send(
        payload => '{}'::jsonb, event => 'changed',
        topic => (select signal_topic from public.settings), private => false);
    exception when others then
      raise warning 'Order signal failed: %', sqlerrm;
    end;
  end if;
  return null;
end
$$;

create trigger orders_signal after insert or update of cancelled_at on public.orders
for each statement execute function public.signal_orders_changed();
create trigger order_parts_signal after update on public.order_parts
for each statement execute function public.signal_orders_changed();

revoke execute on function
  public.create_order(jsonb), public.begin_login(text), public.clear_login(text),
  public.get_signal_topic(), public.signal_orders_changed()
from public, anon, authenticated;
grant execute on function
  public.create_order(jsonb), public.begin_login(text), public.clear_login(text), public.get_signal_topic()
to service_role;
