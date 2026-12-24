-- BREW: menu, orders and the functions the server uses.
-- The browser never talks to the database: RLS is on with no policies, and
-- only service_role (the server's secret key) may read, write or call functions.

create table public.settings (
  id smallint primary key default 1 check (id = 1),
  accepting_orders boolean not null default true
);
insert into public.settings default values;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort_order integer not null default 0,
  visible boolean not null default true,
  seed_key text unique
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories (id),
  name text not null,
  amount text,
  description text,
  allergens text,
  price_cents integer not null check (price_cents >= 0),
  station text not null check (station in ('kitchen', 'bar')),
  image_path text,
  promoted boolean not null default false,
  available boolean not null default true,
  visible boolean not null default true,
  contains_alcohol boolean not null default false,
  sort_order integer not null default 0,
  review_note text,
  seed_key text unique,
  created_at timestamptz not null default now()
);
create index products_category_idx on public.products (category_id, sort_order);

create table public.product_options (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  available boolean not null default true,
  sort_order integer not null default 0
);
create index product_options_product_idx on public.product_options (product_id, sort_order);

create table public.venue_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique default replace(gen_random_uuid()::text, '-', ''),
  active boolean not null default true,
  sort_order integer not null default 0
);

create table public.day_counters (
  business_day date primary key,
  last_no integer not null
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  public_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  request_id uuid not null unique,
  order_no integer not null,
  business_day date not null,
  source text not null check (source in ('customer', 'staff')),
  device_id uuid,
  place_type text not null check (place_type in ('table', 'text', 'bar')),
  table_id uuid references public.venue_tables (id) on delete set null,
  place_label text,
  customer_name text,
  total_cents integer not null check (total_cents >= 0),
  age_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  unique (business_day, order_no)
);
create index orders_created_idx on public.orders (created_at);
create index orders_table_idx on public.orders (table_id, created_at);
create index orders_device_idx on public.orders (device_id, created_at);

create table public.order_parts (
  order_id uuid not null references public.orders (id) on delete cascade,
  station text not null check (station in ('kitchen', 'bar')),
  done_at timestamptz,
  primary key (order_id, station)
);
create index order_parts_open_idx on public.order_parts (station) where done_at is null;
create index order_parts_done_idx on public.order_parts (station, done_at desc) where done_at is not null;

-- Name, option and price are copies, so later menu changes never rewrite history.
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  station text not null,
  product_id uuid references public.products (id) on delete set null,
  line_no integer not null,
  name text not null,
  amount text,
  option_name text,
  unit_price_cents integer not null check (unit_price_cents >= 0),
  quantity integer not null check (quantity between 1 and 20),
  note text,
  foreign key (order_id, station) references public.order_parts (order_id, station) on delete cascade
);
create index order_items_order_idx on public.order_items (order_id, station);
create index order_items_product_idx on public.order_items (product_id);

-- ---------------------------------------------------------------- functions

create function public.get_menu() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'products', p.products
  ) order by c.sort_order, c.name), '[]'::jsonb)
  from categories c
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'amount', p.amount, 'description', p.description,
      'allergens', p.allergens, 'price_cents', p.price_cents, 'available', p.available,
      'contains_alcohol', p.contains_alcohol,
      'options', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', o.id, 'name', o.name, 'price_cents', o.price_cents, 'available', o.available
        ) order by o.sort_order, o.name), '[]'::jsonb)
        from product_options o where o.product_id = p.id)
    ) order by p.sort_order, p.name) as products
    from products p where p.category_id = c.id and p.visible
  ) p
  where c.visible and p.products is not null
$$;

-- Checks everything first and writes only when the whole order is valid.
-- Expected problems come back as {"ok": false, "error": "..."}.
create function public.create_order(p_order jsonb) returns jsonb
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
begin
  -- Repeats of one submission wait here, then find the order already created.
  perform pg_advisory_xact_lock(hashtextextended(v_request::text, 0));
  select * into v_existing from orders where request_id = v_request;
  if found then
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

  insert into day_counters as d (business_day, last_no) values (v_day, 1)
  on conflict (business_day) do update set last_no = d.last_no + 1
  returning last_no into v_no;

  insert into orders (request_id, order_no, business_day, source, device_id, place_type,
                      table_id, place_label, customer_name, total_cents, age_confirmed)
  values (v_request, v_no, v_day, p_order ->> 'source', (p_order ->> 'device_id')::uuid, v_place_type,
          v_table_id, v_place_label, p_order ->> 'customer_name', v_total,
          coalesce((p_order ->> 'age_confirmed')::boolean, false))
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

-- What the customer sees. Null when the token is unknown.
create function public.get_order_status(p_token text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'order_no', o.order_no, 'created_at', o.created_at, 'cancelled', o.cancelled_at is not null,
    'place_type', o.place_type, 'place_label', o.place_label, 'customer_name', o.customer_name,
    'total_cents', o.total_cents,
    'parts', (
      select jsonb_agg(jsonb_build_object(
        'station', p.station, 'done', p.done_at is not null,
        'items', (
          select jsonb_agg(jsonb_build_object(
            'id', i.id, 'name', i.name, 'amount', i.amount, 'option_name', i.option_name,
            'quantity', i.quantity, 'note', i.note, 'unit_price_cents', i.unit_price_cents
          ) order by i.line_no)
          from order_items i where i.order_id = p.order_id and i.station = p.station)
      ) order by p.station desc)
      from order_parts p where p.order_id = o.id))
  from orders o where o.public_token = p_token
$$;

-- Open parts (oldest first) and the latest finished ones for one screen.
create function public.get_station_orders(p_station text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  with chosen as (
    (select p.order_id, p.done_at, o.order_no, o.place_type, o.place_label, o.customer_name, o.created_at
     from order_parts p join orders o on o.id = p.order_id
     where p.station = p_station and p.done_at is null and o.cancelled_at is null)
    union all
    (select p.order_id, p.done_at, o.order_no, o.place_type, o.place_label, o.customer_name, o.created_at
     from order_parts p join orders o on o.id = p.order_id
     where p.station = p_station and p.done_at is not null and o.cancelled_at is null
     order by p.done_at desc limit 50)
  ), cards as (
    select c.done_at, c.created_at, jsonb_build_object(
      'order_id', c.order_id, 'order_no', c.order_no, 'place_type', c.place_type,
      'place_label', c.place_label, 'customer_name', c.customer_name,
      'created_at', c.created_at, 'done_at', c.done_at,
      'items', (
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'name', i.name, 'amount', i.amount, 'option_name', i.option_name,
          'quantity', i.quantity, 'note', i.note
        ) order by i.line_no)
        from order_items i where i.order_id = c.order_id and i.station = p_station)) as card
    from chosen c
  )
  select jsonb_build_object(
    'now', now(),
    'open', coalesce(jsonb_agg(card order by created_at) filter (where done_at is null), '[]'::jsonb),
    'done', coalesce(jsonb_agg(card order by done_at desc) filter (where done_at is not null), '[]'::jsonb))
  from cards
$$;

create function public.set_part_done(p_order_id uuid, p_station text, p_done boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  -- The row lock keeps a cancellation from slipping in between check and update.
  perform 1 from orders where id = p_order_id and cancelled_at is null for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  update order_parts
  set done_at = case when p_done then coalesce(done_at, now()) end
  where order_id = p_order_id and station = p_station;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- Safe to run again: adds only what is missing and never overwrites edits.
create function public.seed_menu(p_menu jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  c jsonb;
  p jsonb;
  v_category uuid;
  v_product uuid;
  v_key text;
  v_added integer := 0;
begin
  for c in select * from jsonb_array_elements(p_menu -> 'categories') loop
    insert into categories (name, sort_order, seed_key)
    values (c ->> 'name', (c ->> 'sort_order')::integer, c ->> 'name')
    on conflict (seed_key) do nothing;
    select id into v_category from categories where seed_key = c ->> 'name';

    for p in select * from jsonb_array_elements(c -> 'products') loop
      v_key := concat_ws('|', c ->> 'name', p ->> 'name', p ->> 'amount');
      v_product := null;
      insert into products (category_id, name, amount, description, price_cents, station,
                            contains_alcohol, promoted, sort_order, review_note, seed_key)
      values (v_category, p ->> 'name', p ->> 'amount', p ->> 'description',
              (p ->> 'price_cents')::integer, p ->> 'station', (p ->> 'contains_alcohol')::boolean,
              (p ->> 'promoted')::boolean, (p ->> 'sort_order')::integer, p ->> 'review_note', v_key)
      on conflict (seed_key) do nothing
      returning id into v_product;

      if v_product is not null then
        v_added := v_added + 1;
        insert into product_options (product_id, name, price_cents, sort_order)
        select v_product, o ->> 'name', (o ->> 'price_cents')::integer, n
        from jsonb_array_elements(p -> 'options') with ordinality as t (o, n);
      end if;
    end loop;
  end loop;
  return jsonb_build_object('added', v_added, 'total', (select count(*) from products));
end
$$;

-- ------------------------------------------------------------------- access

alter table public.settings enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_options enable row level security;
alter table public.venue_tables enable row level security;
alter table public.day_counters enable row level security;
alter table public.orders enable row level security;
alter table public.order_parts enable row level security;
alter table public.order_items enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;

-- Postgres lets everyone run new functions unless told otherwise.
revoke execute on function
  public.get_menu(), public.create_order(jsonb), public.get_order_status(text),
  public.get_station_orders(text), public.set_part_done(uuid, text, boolean), public.seed_menu(jsonb)
from public, anon, authenticated;
grant execute on function
  public.get_menu(), public.create_order(jsonb), public.get_order_status(text),
  public.get_station_orders(text), public.set_part_done(uuid, text, boolean), public.seed_menu(jsonb)
to service_role;
