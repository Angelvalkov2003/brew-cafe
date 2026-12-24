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
