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
