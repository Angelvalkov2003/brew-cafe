-- BREW: добавя Комбота към базата, която вече работи.
-- SQL Editor > New query > постави всичко > Run. Пуска се веднъж; при грешка не променя нищо.
-- Генериран от scripts/build-setup-sql.mjs, не го редактирай на ръка.

begin;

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

-- Очакван резултат: 5.
select count(*) as combos from public.products where combo;
