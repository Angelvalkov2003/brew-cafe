-- BREW: цялата база наведнъж, за НОВ проект в Supabase.
-- SQL Editor > New query > постави всичко > Run. Пуска се само веднъж:
-- при грешка или повторно пускане не се променя нищо.
-- Генериран от scripts/build-setup-sql.mjs, не го редактирай на ръка.

begin;

-- ===== 20261224000000_initial.sql =====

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

-- ===== 20261224010000_admin.sql =====

-- Admin panel: menu editing, order list, cancelling, pausing and cleanup.

-- A cancelled order stays on a screen until someone there has seen it.
alter table public.order_parts add column cancel_seen_at timestamptz;

create or replace function public.get_menu() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'products', p.products
  ) order by c.sort_order, c.name), '[]'::jsonb)
  from categories c
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'amount', p.amount, 'description', p.description,
      'allergens', p.allergens, 'price_cents', p.price_cents, 'available', p.available,
      'contains_alcohol', p.contains_alcohol, 'image_path', p.image_path, 'promoted', p.promoted,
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

create or replace function public.get_station_orders(p_station text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  with chosen as (
    (select p.order_id, p.done_at, o.order_no, o.place_type, o.place_label, o.customer_name,
            o.created_at, o.cancelled_at
     from order_parts p join orders o on o.id = p.order_id
     where p.station = p_station and p.done_at is null
       and (o.cancelled_at is null or p.cancel_seen_at is null))
    union all
    (select p.order_id, p.done_at, o.order_no, o.place_type, o.place_label, o.customer_name,
            o.created_at, o.cancelled_at
     from order_parts p join orders o on o.id = p.order_id
     where p.station = p_station and p.done_at is not null and o.cancelled_at is null
     order by p.done_at desc limit 50)
  ), cards as (
    select c.done_at, c.created_at, jsonb_build_object(
      'order_id', c.order_id, 'order_no', c.order_no, 'place_type', c.place_type,
      'place_label', c.place_label, 'customer_name', c.customer_name,
      'created_at', c.created_at, 'done_at', c.done_at, 'cancelled', c.cancelled_at is not null,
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

create function public.dismiss_cancelled(p_order_id uuid, p_station text) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update order_parts p set cancel_seen_at = coalesce(p.cancel_seen_at, now())
  from orders o
  where o.id = p.order_id and o.cancelled_at is not null
    and p.order_id = p_order_id and p.station = p_station;
  return jsonb_build_object('ok', found);
end
$$;

-- -------------------------------------------------------------------- menu

create function public.get_admin_menu() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'visible', c.visible,
    'products', (
      select coalesce(jsonb_agg(
        to_jsonb(p) - 'seed_key' - 'created_at' || jsonb_build_object('options', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', o.id, 'name', o.name, 'price_cents', o.price_cents, 'available', o.available
          ) order by o.sort_order, o.name), '[]'::jsonb)
          from product_options o where o.product_id = p.id))
        order by p.sort_order, p.name), '[]'::jsonb)
      from products p where p.category_id = c.id)
  ) order by c.sort_order, c.name), '[]'::jsonb)
  from categories c
$$;

-- Creates or updates a product with its options. An option keeps its id when it
-- is edited, so carts already on customers' phones stay valid.
create function public.save_product(p_product jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_id uuid := (p_product ->> 'id')::uuid;
  v_category uuid := (p_product ->> 'category_id')::uuid;
  v_new products%rowtype;
  v_old_image text;
  o record;
begin
  if not exists (select 1 from categories where id = v_category) then
    return jsonb_build_object('ok', false, 'error', 'category_not_found');
  end if;
  v_new := jsonb_populate_record(null::products, p_product);
  v_new.sort_order := coalesce(v_new.sort_order,
    (select coalesce(max(sort_order), 0) + 1 from products where category_id = v_category));

  if v_id is null then
    insert into products (category_id, name, amount, description, allergens, price_cents, station,
      image_path, promoted, available, visible, contains_alcohol, sort_order, review_note)
    values (v_category, v_new.name, v_new.amount, v_new.description, v_new.allergens,
      v_new.price_cents, v_new.station, v_new.image_path, v_new.promoted, v_new.available,
      v_new.visible, v_new.contains_alcohol, v_new.sort_order, v_new.review_note)
    returning id into v_id;
  else
    select image_path into v_old_image from products where id = v_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    update products set category_id = v_category, name = v_new.name, amount = v_new.amount,
      description = v_new.description, allergens = v_new.allergens, price_cents = v_new.price_cents,
      station = v_new.station, image_path = v_new.image_path, promoted = v_new.promoted,
      available = v_new.available, visible = v_new.visible, contains_alcohol = v_new.contains_alcohol,
      sort_order = v_new.sort_order, review_note = v_new.review_note
    where id = v_id;
  end if;

  delete from product_options where product_id = v_id and id not in (
    select (x ->> 'id')::uuid from jsonb_array_elements(p_product -> 'options') x
    where x ->> 'id' is not null);
  for o in
    select (x ->> 'id')::uuid as id, x ->> 'name' as name, (x ->> 'price_cents')::integer as price_cents,
           (x ->> 'available')::boolean as available, n::integer as sort_order
    from jsonb_array_elements(p_product -> 'options') with ordinality as t (x, n)
  loop
    update product_options set name = o.name, price_cents = o.price_cents,
      available = o.available, sort_order = o.sort_order
    where id = o.id and product_id = v_id;
    if not found then
      insert into product_options (product_id, name, price_cents, available, sort_order)
      values (v_id, o.name, o.price_cents, o.available, o.sort_order);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'id', v_id,
    'replaced_image', case when v_old_image is distinct from v_new.image_path then v_old_image end);
end
$$;

create function public.set_product_flag(p_id uuid, p_flag text, p_value boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update products set
    available = case when p_flag = 'available' then p_value else available end,
    promoted = case when p_flag = 'promoted' then p_value else promoted end,
    visible = case when p_flag = 'visible' then p_value else visible end
  where id = p_id and p_flag in ('available', 'promoted', 'visible');
  return jsonb_build_object('ok', found);
end
$$;

create function public.save_category(p_id uuid, p_name text, p_visible boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from categories where lower(name) = lower(p_name) and id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'error', 'name_taken');
  end if;
  if p_id is null then
    insert into categories (name, visible, sort_order)
    values (p_name, p_visible, (select coalesce(max(sort_order), 0) + 1 from categories));
  else
    update categories set name = p_name, visible = p_visible where id = p_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- Swaps a category with its neighbour: -1 is up, 1 is down.
create function public.move_category(p_id uuid, p_step integer) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  perform 1 from categories order by id for update;
  with numbered as (
    select id, row_number() over (order by sort_order, name) as n from categories
  ), swap as (
    select a.n as from_n, b.n as to_n from numbered a
    join numbered b on b.n = a.n + sign(p_step) where a.id = p_id
  )
  update categories c set sort_order = case n.n when s.from_n then s.to_n when s.to_n then s.from_n else n.n end
  from numbered n, swap s where n.id = c.id;
  return jsonb_build_object('ok', found);
end
$$;

create function public.delete_category(p_id uuid) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from products where category_id = p_id) then
    return jsonb_build_object('ok', false, 'error', 'not_empty');
  end if;
  delete from categories where id = p_id;
  return jsonb_build_object('ok', found);
end
$$;

-- ---------------------------------------------------------------- settings

create function public.get_accepting_orders() returns boolean
language sql stable set search_path = public, pg_temp as $$
  select accepting_orders from settings
$$;

create function public.set_accepting_orders(p_value boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update settings set accepting_orders = p_value where id = 1;
  return jsonb_build_object('ok', found);
end
$$;

-- ------------------------------------------------------------------ orders

create function public.get_orders(p_filter jsonb) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  with found as (
    select o.*, s.status
    from orders o
    cross join lateral (
      select case
        when o.cancelled_at is not null then 'cancelled'
        when bool_and(p.done_at is not null) then 'done'
        when bool_or(p.done_at is not null) then 'partial'
        else 'new' end as status
      from order_parts p where p.order_id = o.id
    ) s
    where (p_filter ->> 'day' is null or o.business_day = (p_filter ->> 'day')::date)
      and (p_filter ->> 'status' is null or s.status = p_filter ->> 'status')
      and (p_filter ->> 'search' is null
        or o.order_no::text = p_filter ->> 'search'
        or position(lower(p_filter ->> 'search') in
                    lower(concat_ws(' ', o.place_label, o.customer_name))) > 0)
  ), page as (
    select * from found order by created_at desc, order_no desc
    limit 50 offset (p_filter ->> 'offset')::integer
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'orders', coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'order_no', o.order_no, 'created_at', o.created_at, 'source', o.source,
      'status', o.status, 'place_type', o.place_type, 'place_label', o.place_label,
      'customer_name', o.customer_name, 'total_cents', o.total_cents,
      'items', (
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'name', i.name, 'amount', i.amount, 'option_name', i.option_name,
          'quantity', i.quantity, 'note', i.note, 'unit_price_cents', i.unit_price_cents,
          'station', i.station) order by i.line_no)
        from order_items i where i.order_id = o.id)
    ) order by o.created_at desc, o.order_no desc), '[]'::jsonb))
  from page o
$$;

create function public.cancel_order(p_id uuid) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update orders set cancelled_at = coalesce(cancelled_at, now()) where id = p_id;
  return jsonb_build_object('ok', found);
end
$$;

create function public.count_old_orders() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('count', count(*), 'oldest', min(created_at), 'newest', max(created_at))
  from orders where created_at < now() - interval '1 month'
$$;

-- Parts and items go with their order. Products, tables and numbering stay.
create function public.delete_old_orders() returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_deleted integer;
begin
  delete from orders where created_at < now() - interval '1 month';
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', true, 'deleted', v_deleted);
end
$$;

-- ------------------------------------------------------------------ access

do $$
declare
  f text;
begin
  foreach f in array array[
    'dismiss_cancelled(uuid, text)', 'get_admin_menu()', 'save_product(jsonb)',
    'set_product_flag(uuid, text, boolean)', 'save_category(uuid, text, boolean)',
    'move_category(uuid, integer)', 'delete_category(uuid)', 'get_accepting_orders()',
    'set_accepting_orders(boolean)', 'get_orders(jsonb)', 'cancel_order(uuid)',
    'count_old_orders()', 'delete_old_orders()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;

  -- Photos: anyone may view, only the server uploads. The local database has no storage.
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('products', 'products', true, 2097152, array['image/webp'])
    on conflict (id) do nothing;
  end if;
end
$$;

-- ===== 20261224020000_tables.sql =====

-- Tables and their QR codes. The random code is what proves someone scanned a table.

insert into public.venue_tables (name, sort_order)
select 'Маса ' || n, n from generate_series(1, 10) n
where not exists (select 1 from public.venue_tables);

create function public.get_tables() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'name', name, 'code', code, 'active', active) order by sort_order, name), '[]'::jsonb)
  from venue_tables
$$;

-- Null when the code is unknown, replaced or switched off.
create function public.get_table_by_code(p_code text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', id, 'name', name)
  from venue_tables where code = p_code and active
$$;

create function public.save_table(p_id uuid, p_name text, p_active boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from venue_tables where lower(name) = lower(p_name) and id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'error', 'table_name_taken');
  end if;
  if p_id is null then
    insert into venue_tables (name, active, sort_order)
    values (p_name, p_active, (select coalesce(max(sort_order), 0) + 1 from venue_tables));
  else
    update venue_tables set name = p_name, active = p_active where id = p_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end
$$;

create function public.replace_table_code(p_id uuid) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  update venue_tables set code = replace(gen_random_uuid()::text, '-', '') where id = p_id;
  return jsonb_build_object('ok', found);
end
$$;

-- Old orders keep the table's name.
create function public.delete_table(p_id uuid) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  delete from venue_tables where id = p_id;
  return jsonb_build_object('ok', found);
end
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'get_tables()', 'get_table_by_code(text)', 'save_table(uuid, text, boolean)',
    'replace_table_code(uuid)', 'delete_table(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end
$$;

-- ===== 20261224030000_live.sql =====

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

-- ===== 20261224040000_edits.sql =====

-- Two people editing at once must not undo each other's changes.

alter table public.products add column version integer not null default 1;

create function public.bump_product_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  return new;
end
$$;
revoke execute on function public.bump_product_version() from public, anon, authenticated;

create trigger products_version before update on public.products
for each row execute function public.bump_product_version();

-- Same as before, but refuses a form opened before someone else's change.
create or replace function public.save_product(p_product jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_id uuid := (p_product ->> 'id')::uuid;
  v_category uuid := (p_product ->> 'category_id')::uuid;
  v_new products%rowtype;
  v_old_image text;
  v_version integer;
  o record;
begin
  if not exists (select 1 from categories where id = v_category) then
    return jsonb_build_object('ok', false, 'error', 'category_not_found');
  end if;
  v_new := jsonb_populate_record(null::products, p_product);
  v_new.sort_order := coalesce(v_new.sort_order,
    (select coalesce(max(sort_order), 0) + 1 from products where category_id = v_category));

  if v_id is null then
    insert into products (category_id, name, amount, description, allergens, price_cents, station,
      image_path, promoted, available, visible, contains_alcohol, sort_order, review_note)
    values (v_category, v_new.name, v_new.amount, v_new.description, v_new.allergens,
      v_new.price_cents, v_new.station, v_new.image_path, v_new.promoted, v_new.available,
      v_new.visible, v_new.contains_alcohol, v_new.sort_order, v_new.review_note)
    returning id into v_id;
  else
    select image_path, version into v_old_image, v_version from products where id = v_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    if v_new.version is distinct from v_version then
      return jsonb_build_object('ok', false, 'error', 'changed');
    end if;
    update products set category_id = v_category, name = v_new.name, amount = v_new.amount,
      description = v_new.description, allergens = v_new.allergens, price_cents = v_new.price_cents,
      station = v_new.station, image_path = v_new.image_path, promoted = v_new.promoted,
      available = v_new.available, visible = v_new.visible, contains_alcohol = v_new.contains_alcohol,
      sort_order = v_new.sort_order, review_note = v_new.review_note
    where id = v_id;
  end if;

  delete from product_options where product_id = v_id and id not in (
    select (x ->> 'id')::uuid from jsonb_array_elements(p_product -> 'options') x
    where x ->> 'id' is not null);
  for o in
    select (x ->> 'id')::uuid as id, x ->> 'name' as name, (x ->> 'price_cents')::integer as price_cents,
           (x ->> 'available')::boolean as available, n::integer as sort_order
    from jsonb_array_elements(p_product -> 'options') with ordinality as t (x, n)
  loop
    update product_options set name = o.name, price_cents = o.price_cents,
      available = o.available, sort_order = o.sort_order
    where id = o.id and product_id = v_id;
    if not found then
      insert into product_options (product_id, name, price_cents, available, sort_order)
      values (v_id, o.name, o.price_cents, o.available, o.sort_order);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'id', v_id,
    'replaced_image', case when v_old_image is distinct from v_new.image_path then v_old_image end);
end
$$;

-- Same as before, but a null keeps the current value.
create or replace function public.save_category(p_id uuid, p_name text, p_visible boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from categories where lower(name) = lower(p_name) and id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'error', 'name_taken');
  end if;
  if p_id is null then
    insert into categories (name, visible, sort_order)
    values (p_name, p_visible, (select coalesce(max(sort_order), 0) + 1 from categories));
  else
    update categories set name = coalesce(p_name, name), visible = coalesce(p_visible, visible) where id = p_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.save_table(p_id uuid, p_name text, p_active boolean) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from venue_tables where lower(name) = lower(p_name) and id is distinct from p_id) then
    return jsonb_build_object('ok', false, 'error', 'table_name_taken');
  end if;
  if p_id is null then
    insert into venue_tables (name, active, sort_order)
    values (p_name, p_active, (select coalesce(max(sort_order), 0) + 1 from venue_tables));
  else
    update venue_tables set name = coalesce(p_name, name), active = coalesce(p_active, active) where id = p_id;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- ===== 20261224050000_combos.sql =====

-- Combos: one product, one price, prepared by the kitchen, the bar or both.

alter table public.products
  add column combo boolean not null default false,
  -- What each screen has to prepare when both take part.
  add column kitchen_part text,
  add column bar_part text;
alter table public.products drop constraint products_station_check;
alter table public.products add constraint products_station_check
  check (station in ('kitchen', 'bar') or (station = 'both' and kitchen_part is not null and bar_part is not null));

-- The three below are the same as before, plus combos.
create or replace function public.get_menu() returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'products', p.products
  ) order by c.sort_order, c.name), '[]'::jsonb)
  from categories c
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'amount', p.amount, 'description', p.description,
      'allergens', p.allergens, 'price_cents', p.price_cents, 'available', p.available,
      'contains_alcohol', p.contains_alcohol, 'image_path', p.image_path, 'promoted', p.promoted, 'combo', p.combo,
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

create or replace function public.save_product(p_product jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_id uuid := (p_product ->> 'id')::uuid;
  v_category uuid := (p_product ->> 'category_id')::uuid;
  v_new products%rowtype;
  v_old_image text;
  v_version integer;
  o record;
begin
  if not exists (select 1 from categories where id = v_category) then
    return jsonb_build_object('ok', false, 'error', 'category_not_found');
  end if;
  v_new := jsonb_populate_record(null::products, p_product);
  v_new.combo := coalesce(v_new.combo, false);
  v_new.sort_order := coalesce(v_new.sort_order,
    (select coalesce(max(sort_order), 0) + 1 from products where category_id = v_category));

  if v_id is null then
    insert into products (category_id, name, amount, description, allergens, price_cents, station,
      image_path, promoted, available, visible, contains_alcohol, sort_order, review_note,
      combo, kitchen_part, bar_part)
    values (v_category, v_new.name, v_new.amount, v_new.description, v_new.allergens,
      v_new.price_cents, v_new.station, v_new.image_path, v_new.promoted, v_new.available,
      v_new.visible, v_new.contains_alcohol, v_new.sort_order, v_new.review_note,
      v_new.combo, v_new.kitchen_part, v_new.bar_part)
    returning id into v_id;
  else
    select image_path, version into v_old_image, v_version from products where id = v_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    if v_new.version is distinct from v_version then
      return jsonb_build_object('ok', false, 'error', 'changed');
    end if;
    update products set category_id = v_category, name = v_new.name, amount = v_new.amount,
      description = v_new.description, allergens = v_new.allergens, price_cents = v_new.price_cents,
      station = v_new.station, image_path = v_new.image_path, promoted = v_new.promoted,
      available = v_new.available, visible = v_new.visible, contains_alcohol = v_new.contains_alcohol,
      sort_order = v_new.sort_order, review_note = v_new.review_note,
      combo = v_new.combo, kitchen_part = v_new.kitchen_part, bar_part = v_new.bar_part
    where id = v_id;
  end if;

  delete from product_options where product_id = v_id and id not in (
    select (x ->> 'id')::uuid from jsonb_array_elements(p_product -> 'options') x
    where x ->> 'id' is not null);
  for o in
    select (x ->> 'id')::uuid as id, x ->> 'name' as name, (x ->> 'price_cents')::integer as price_cents,
           (x ->> 'available')::boolean as available, n::integer as sort_order
    from jsonb_array_elements(p_product -> 'options') with ordinality as t (x, n)
  loop
    update product_options set name = o.name, price_cents = o.price_cents,
      available = o.available, sort_order = o.sort_order
    where id = o.id and product_id = v_id;
    if not found then
      insert into product_options (product_id, name, price_cents, available, sort_order)
      values (v_id, o.name, o.price_cents, o.available, o.sort_order);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'id', v_id,
    'replaced_image', case when v_old_image is distinct from v_new.image_path then v_old_image end);
end
$$;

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
  v_station text;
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
    -- A combo for both screens becomes one line on each; the kitchen's carries the price.
    foreach v_station in array case when v_product.station = 'both' then array['kitchen', 'bar'] else array[v_product.station] end
    loop
      v_lines := v_lines || jsonb_build_object(
        'line_no', v_item.line_no, 'station', v_station, 'product_id', v_product.id,
        'name', v_product.name, 'amount', v_product.amount,
        'option_name', nullif(concat_ws(', ',
          case when v_product.station = 'both' then
            case v_station when 'kitchen' then v_product.kitchen_part else v_product.bar_part end
          end,
          case when v_item.option_id is not null then v_option.name end), ''),
        'unit_price_cents', case when v_product.station = 'both' and v_station = 'bar' then 0 else v_product.price_cents end,
        'quantity', v_item.quantity, 'note', v_item.note);
    end loop;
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

-- ===== Меню =====

select public.seed_menu($menu${
 "currency": "EUR",
 "source": "public/IMG_8692.jpeg",
 "categories": [
  {
   "name": "Топли напитки",
   "sort_order": 1,
   "products": [
    {
     "name": "Кафе еспресо",
     "amount": null,
     "price_cents": 150,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Кафе без кофеин",
     "amount": null,
     "price_cents": 150,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Капучино",
     "amount": null,
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Чай",
     "amount": null,
     "price_cents": 180,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    },
    {
     "name": "Горещ шоколад",
     "amount": null,
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Лате Макиато",
     "amount": null,
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    },
    {
     "name": "Матча",
     "amount": null,
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Нескуик",
     "amount": null,
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 8,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мляко с Нес",
     "amount": null,
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 9,
     "options": [],
     "review_note": null
    },
    {
     "name": "Нескафе 3в1",
     "amount": null,
     "price_cents": 150,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 10,
     "options": [],
     "review_note": null
    },
    {
     "name": "Каничка мляко",
     "amount": null,
     "price_cents": 50,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 11,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мед",
     "amount": null,
     "price_cents": 50,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 12,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Безалкохолни напитки",
   "sort_order": 2,
   "products": [
    {
     "name": "Кока Кола",
     "amount": "250 мл",
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [
      {
       "name": "Кока Кола",
       "price_cents": 200
      },
      {
       "name": "Кока Кола зеро",
       "price_cents": 200
      },
      {
       "name": "Фанта",
       "price_cents": 200
      },
      {
       "name": "Спрайт",
       "price_cents": 200
      }
     ],
     "review_note": null
    },
    {
     "name": "Шепс",
     "amount": "250 мл",
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [
      {
       "name": "мандарина",
       "price_cents": 200
      },
      {
       "name": "тоник",
       "price_cents": 200
      },
      {
       "name": "розов тоник",
       "price_cents": 200
      }
     ],
     "review_note": null
    },
    {
     "name": "Газирана вода/Сода",
     "amount": "250 мл",
     "price_cents": 160,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [
      {
       "name": "газирана вода",
       "price_cents": 160
      },
      {
       "name": "сода",
       "price_cents": 160
      }
     ],
     "review_note": null
    },
    {
     "name": "Сок Cappy",
     "amount": "250 мл",
     "price_cents": 230,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": "В менюто няма изброени вкусове"
    },
    {
     "name": "Ред Бул",
     "amount": "250 мл",
     "price_cents": 320,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Минерална вода",
     "amount": "330 мл",
     "price_cents": 150,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    },
    {
     "name": "Минерална вода",
     "amount": "1 л",
     "price_cents": 210,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Фреш",
     "amount": "300 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 8,
     "options": [
      {
       "name": "портокал",
       "price_cents": 350
      },
      {
       "name": "грейпфрут",
       "price_cents": 350
      },
      {
       "name": "цитрус микс",
       "price_cents": 350
      }
     ],
     "review_note": null
    },
    {
     "name": "Студен чай Fuzetea",
     "amount": "250 мл",
     "price_cents": 210,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 9,
     "options": [],
     "review_note": "В менюто няма изброени вкусове"
    },
    {
     "name": "Домашна лимонада",
     "amount": "300 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 10,
     "options": [
      {
       "name": "ягода",
       "price_cents": 350
      },
      {
       "name": "малина",
       "price_cents": 350
      },
      {
       "name": "боровинка",
       "price_cents": 350
      },
      {
       "name": "бъз",
       "price_cents": 350
      },
      {
       "name": "диня",
       "price_cents": 350
      },
      {
       "name": "смокиня",
       "price_cents": 350
      }
     ],
     "review_note": null
    },
    {
     "name": "Цитронада",
     "amount": "300 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 11,
     "options": [],
     "review_note": null
    },
    {
     "name": "Фрапе",
     "amount": "250 мл",
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 12,
     "options": [],
     "review_note": null
    },
    {
     "name": "Айс Лате",
     "amount": "220 мл",
     "price_cents": 270,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 13,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Бира",
   "sort_order": 3,
   "products": [
    {
     "name": "Карлсберг наливна",
     "amount": "330 мл",
     "price_cents": 270,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Карлсберг наливна",
     "amount": "500 мл",
     "price_cents": 330,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Шуменско наливна",
     "amount": "330 мл",
     "price_cents": 180,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Шуменско наливна",
     "amount": "500 мл",
     "price_cents": 220,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    },
    {
     "name": "Карлсберг без алкохол",
     "amount": "330 мл",
     "price_cents": 280,
     "description": null,
     "station": "bar",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Будвайзер",
     "amount": "330 мл",
     "price_cents": 290,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    },
    {
     "name": "Туборг",
     "amount": "330 мл",
     "price_cents": 230,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Блан",
     "amount": "330 мл",
     "price_cents": 290,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 8,
     "options": [],
     "review_note": null
    },
    {
     "name": "Корона",
     "amount": "330 мл",
     "price_cents": 330,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 9,
     "options": [],
     "review_note": null
    },
    {
     "name": "Пиринско",
     "amount": "500 мл",
     "price_cents": 210,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 10,
     "options": [],
     "review_note": null
    },
    {
     "name": "Самърсби",
     "amount": "330 мл",
     "price_cents": 260,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 11,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Водка",
   "sort_order": 4,
   "products": [
    {
     "name": "Аляска",
     "amount": "50 мл",
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Финландия",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Рейка",
     "amount": "50 мл",
     "price_cents": 450,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Грей Гус",
     "amount": "50 мл",
     "price_cents": 650,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Уиски",
   "sort_order": 5,
   "products": [
    {
     "name": "Джеймисън",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Джим Бийм",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Бушмилс",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Джони Уолкър - червен етикет",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    },
    {
     "name": "Джак Даниелс",
     "amount": "50 мл",
     "price_cents": 420,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Гленфидич - 12г",
     "amount": "50 мл",
     "price_cents": 650,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    },
    {
     "name": "Блек Буш",
     "amount": "50 мл",
     "price_cents": 450,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мейкърс Марк",
     "amount": "50 мл",
     "price_cents": 400,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 8,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Ракия",
   "sort_order": 6,
   "products": [
    {
     "name": "Аристократ",
     "amount": "50 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Бургас 63",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Културна",
     "amount": "50 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Джин",
   "sort_order": 7,
   "products": [
    {
     "name": "Бомбай",
     "amount": "50 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Бийфитър",
     "amount": "50 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Ликьори",
   "sort_order": 8,
   "products": [
    {
     "name": "Мартини Драй",
     "amount": "50 мл",
     "price_cents": 350,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Бейлис",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Кампари",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Шотове",
   "sort_order": 9,
   "products": [
    {
     "name": "Текила",
     "amount": "25 мл",
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Йегермайстер",
     "amount": "25 мл",
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Скинос",
     "amount": "25 мл",
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Афтършок",
     "amount": "25 мл",
     "price_cents": 250,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [
      {
       "name": "син",
       "price_cents": 250
      },
      {
       "name": "черен",
       "price_cents": 250
      }
     ],
     "review_note": null
    }
   ]
  },
  {
   "name": "Анасонови напитки",
   "sort_order": 10,
   "products": [
    {
     "name": "Узо Пломари",
     "amount": "50 мл",
     "price_cents": 220,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Узо Бабадзин",
     "amount": "50 мл",
     "price_cents": 200,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": "В менюто е отпечатано \"2,0€\""
    },
    {
     "name": "Перно",
     "amount": "50 мл",
     "price_cents": 300,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мента",
     "amount": "50 мл",
     "price_cents": 500,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": "Необичайно висока цена спрямо категорията, да се потвърди"
    }
   ]
  },
  {
   "name": "Коктейли",
   "sort_order": 11,
   "products": [
    {
     "name": "Аперол Шприц",
     "amount": "250 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Аперол Кампари Шприц",
     "amount": "250 мл",
     "price_cents": 700,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Блъди Мери",
     "amount": "250 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Водка Мартини",
     "amount": "130 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мохито",
     "amount": "250 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Маргарита",
     "amount": "100 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    },
    {
     "name": "Хюго Шприц",
     "amount": "250 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Форест джин тоник",
     "amount": "250 мл",
     "price_cents": 600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 8,
     "options": [],
     "review_note": null
    },
    {
     "name": "Малинов бриз",
     "amount": "250 мл",
     "price_cents": 450,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 9,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Вино",
   "sort_order": 12,
   "products": [
    {
     "name": "Нелсън Клифс - Совиньон Блан",
     "amount": "200 мл",
     "price_cents": 470,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Търтъл - Совиньон Блан",
     "amount": "750 мл",
     "price_cents": 1600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Търтъл - Розе",
     "amount": "750 мл",
     "price_cents": 1600,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Бабич - Совиньон Блан",
     "amount": "750 мл",
     "price_cents": 3000,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    },
    {
     "name": "Ямантиеви - Сира",
     "amount": "200 мл",
     "price_cents": 400,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 5,
     "options": [],
     "review_note": null
    },
    {
     "name": "Мидалидаре - Сира",
     "amount": "750 мл",
     "price_cents": 2000,
     "description": null,
     "station": "bar",
     "contains_alcohol": true,
     "promoted": false,
     "sort_order": 6,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Салати",
   "sort_order": 13,
   "products": [
    {
     "name": "Млечна салата",
     "amount": "250 г",
     "price_cents": 400,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Шопска салата",
     "amount": "400 г",
     "price_cents": 550,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Овчарска салата",
     "amount": "450 г",
     "price_cents": 600,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    },
    {
     "name": "Салата капрезе",
     "amount": "350 г",
     "price_cents": 600,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 4,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Сухи мезета",
   "sort_order": 14,
   "products": [
    {
     "name": "Луканка",
     "amount": "100 г",
     "price_cents": 300,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Телешки суджук",
     "amount": "100 г",
     "price_cents": 400,
     "description": "Директно от производител",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Кашкавал",
     "amount": "100 г",
     "price_cents": 250,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": null
    }
   ]
  },
  {
   "name": "Стартери / Основни ястия",
   "sort_order": 15,
   "products": [
    {
     "name": "Принцеса с кашкавал",
     "amount": null,
     "price_cents": 250,
     "description": "Запечен хляб, разтопен кашкавал и аромат на балканска чубрица",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [],
     "review_note": null
    },
    {
     "name": "Принцеса с шунка и кашкавал",
     "amount": null,
     "price_cents": 300,
     "description": "Запечен хляб със сочна шунка, разтопен кашкавал и аромат на балканска чубрица",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": null
    },
    {
     "name": "Клуб сандвич",
     "amount": null,
     "price_cents": 550,
     "description": "Шунка, пуешко филе, кашкавал, чедър, свежа маруля, домат, майонеза Хайнц или чедър сос",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [
      {
       "name": "майонеза Хайнц",
       "price_cents": 550
      },
      {
       "name": "чедър сос",
       "price_cents": 550
      }
     ],
     "review_note": null
    },
    {
     "name": "Тортила хрупкаво пиле",
     "amount": "300 г",
     "price_cents": 750,
     "description": "Хрупкаво пиле, свеж домат и краставица, тънки хрупкави картофки и кремообразна майонеза, завити в топла тортила. По желание с чеснов сос",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 4,
     "options": [
      {
       "name": "без чеснов сос",
       "price_cents": 750
      },
      {
       "name": "с чеснов сос",
       "price_cents": 750
      }
     ],
     "review_note": null
    },
    {
     "name": "Картофки",
     "amount": "300 г",
     "price_cents": 380,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 5,
     "options": [
      {
       "name": "класически френски",
       "price_cents": 380
      },
      {
       "name": "уеджис",
       "price_cents": 400
      },
      {
       "name": "уеджис пикантни",
       "price_cents": 400
      }
     ],
     "review_note": "Менюто дава \"3,80€ / 4,00€\" за три вида; коя цена за кой вид е, е предположение"
    },
    {
     "name": "Панирани пилешки мини филенца",
     "amount": "300 г",
     "price_cents": 600,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 6,
     "options": [
      {
       "name": "майонеза Хайнц",
       "price_cents": 600
      },
      {
       "name": "домашен чеснов сос",
       "price_cents": 600
      }
     ],
     "review_note": null
    },
    {
     "name": "Хрупкави топени сиренца",
     "amount": "300 г",
     "price_cents": 550,
     "description": "Със сладко от боровинки",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 7,
     "options": [],
     "review_note": null
    },
    {
     "name": "Пилешки сърчица",
     "amount": "300 г",
     "price_cents": 600,
     "description": "С масло, лук и подправки, поръсени с кашкавал",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 8,
     "options": [],
     "review_note": null
    },
    {
     "name": "Пилешка пържола от бут",
     "amount": "300 г",
     "price_cents": 700,
     "description": "Маринована",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 9,
     "options": [],
     "review_note": null
    },
    {
     "name": "Свинска вратна пържола",
     "amount": "300 г",
     "price_cents": 650,
     "description": "С масло и билки",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 10,
     "options": [],
     "review_note": null
    },
    {
     "name": "Свински гърди в масло",
     "amount": "300 г",
     "price_cents": 650,
     "description": "Крехко, сочно свинско месо, запечено в масло с ароматни билки и подправки. Богат вкус. Златиста коричка.",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 11,
     "options": [],
     "review_note": null
    },
    {
     "name": "Миланска наденица",
     "amount": "300 г",
     "price_cents": 650,
     "description": "Сочна наденица в стил карначе, пълнена с гъби и кашкавал. Хрупкава отвън, сочна отвътре.",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 12,
     "options": [],
     "review_note": null
    },
    {
     "name": "Кюфте",
     "amount": "100 г",
     "price_cents": 240,
     "description": "Класическо кюфте по селски от подбрано мляно месо.",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 13,
     "options": [],
     "review_note": null
    },
    {
     "name": "Ядки",
     "amount": "100 г",
     "price_cents": 300,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 14,
     "options": [
      {
       "name": "бадеми",
       "price_cents": 300
      },
      {
       "name": "кашу",
       "price_cents": 300
      }
     ],
     "review_note": "Неясно дали е избор или микс; може да се приготвя на бара"
    },
    {
     "name": "Маслинки с бадем",
     "amount": "100 г",
     "price_cents": 300,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 15,
     "options": [],
     "review_note": "Може да се приготвя на бара"
    }
   ]
  },
  {
   "name": "Нашите десерти",
   "sort_order": 16,
   "products": [
    {
     "name": "Топка сладолед",
     "amount": "50 г",
     "price_cents": 150,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 1,
     "options": [
      {
       "name": "страчатела",
       "price_cents": 150
      },
      {
       "name": "ягода",
       "price_cents": 150
      },
      {
       "name": "шоколад",
       "price_cents": 150
      },
      {
       "name": "ванилия",
       "price_cents": 150
      }
     ],
     "review_note": "Може да се приготвя на бара"
    },
    {
     "name": "Торта парче",
     "amount": "150 г",
     "price_cents": 550,
     "description": "Попитай за наличните видове",
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 2,
     "options": [],
     "review_note": "Може да се приготвя на бара"
    },
    {
     "name": "Чия пудинг",
     "amount": "330 г",
     "price_cents": 370,
     "description": null,
     "station": "kitchen",
     "contains_alcohol": false,
     "promoted": false,
     "sort_order": 3,
     "options": [],
     "review_note": "Може да се приготвя на бара"
    }
   ]
  }
 ]
}$menu$::jsonb);

-- ===== Комбота =====

-- Примерни комбота: имената и цените са измислени. Сменят се от Админ > Продукти.
with category as (
  insert into public.categories (name, sort_order)
  select 'Комбота', coalesce(min(sort_order), 1) - 1 from public.categories returning id
)
insert into public.products (category_id, name, description, kitchen_part, bar_part, image_path,
  price_cents, contains_alcohol, sort_order, station, combo, review_note)
select category.id, d.*, 'both', true, 'Примерно комбо: името и цената са измислени.'
from category, (values
  ('Комбо Пържола и бира', 'Сочна пържола с хрупкави картофи и студена наливна бира.', 'Пържола с картофи и сос', 'Наливна бира 500 мл', 'c0b00000-0000-4000-8000-000000000001.webp', 1290, true, 1),
  ('Комбо Клуб сандвич', 'Клуб сандвич и домашна лимонада.', 'Клуб сандвич', 'Домашна лимонада', 'c0b00000-0000-4000-8000-000000000002.webp', 890, false, 2),
  ('Комбо Салата и вино', 'Свежа салата с прошуто и чаша бяло вино.', 'Салата с прошуто', 'Чаша бяло вино', 'c0b00000-0000-4000-8000-000000000003.webp', 1090, true, 3),
  ('Комбо Картофи и коктейл', 'Картофи със сос и освежаващ коктейл.', 'Картофи със сос', 'Коктейл по избор на бармана', 'c0b00000-0000-4000-8000-000000000004.webp', 1190, true, 4),
  ('Комбо Сладко и кафе', 'Парче торта и капучино.', 'Торта парче', 'Капучино', 'c0b00000-0000-4000-8000-000000000005.webp', 690, false, 5)
) as d;

commit;

-- Очакван резултат: 109 продукта (5 от тях примерни комбота), 10 маси.
select (select count(*) from public.products) as products, (select count(*) from public.venue_tables) as tables;
