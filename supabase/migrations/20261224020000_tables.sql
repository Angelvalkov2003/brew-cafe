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
