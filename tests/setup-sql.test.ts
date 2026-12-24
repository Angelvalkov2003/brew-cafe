import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "vitest";
import { openLocalDb } from "@/lib/server/local-db";
import { buildCombosSql, buildSetupSql } from "../scripts/build-setup-sql.mjs";

// What a new Supabase project already has.
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]);
  create schema realtime;
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
  returns void language sql as 'select null::void';`;

test("setup.sql is current, builds a complete database once, and leaves it closed", { timeout: 40_000 }, async () => {
  const sql = (await readFile("supabase/setup.sql", "utf8")).replace(/\r\n/g, "\n");
  expect(sql).toBe(buildSetupSql());

  const db = await PGlite.create("memory://");
  await db.exec(SUPABASE);
  const results = await db.exec(sql);
  expect(results.at(-1)!.rows).toEqual([{ products: 109, tables: 10 }]);
  expect((await db.query("select id, public from storage.buckets")).rows).toEqual([{ id: "products", public: true }]);

  // Supabase opens new tables and functions to visitors by default; ours must not be.
  const { rows: open } = await db.query(`
    select r.rolname, c.oid::regclass::text as name from pg_class c, pg_roles r
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and r.rolname in ('anon', 'authenticated')
      and has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate')
    union all
    select r.rolname, p.oid::regprocedure::text from pg_proc p, pg_roles r
    where p.pronamespace = 'public'::regnamespace and r.rolname in ('anon', 'authenticated')
      and has_function_privilege(r.oid, p.oid, 'execute')`);
  expect(open).toEqual([]);

  // The same as what development and the tests run on.
  const names = "select p.oid::regprocedure::text as n, md5(prosrc) as body from pg_proc p where pronamespace = 'public'::regnamespace order by 1";
  const reference = await openLocalDb("memory://");
  expect((await db.query(names)).rows).toEqual((await reference.query(names)).rows);

  await db.exec("set role service_role");
  const { rows } = await db.query<{ m: { products: { id: string; name: string }[] }[] }>("select get_menu() as m");
  const tea = rows[0].m.flatMap((c) => c.products).find((p) => p.name === "Чай")!;
  const order = await db.query("select create_order($1::jsonb) as r", [{
    request_id: crypto.randomUUID(), source: "staff", place_type: "bar", customer_name: "Ани",
    items: [{ product_id: tea.id, option_id: null, quantity: 1, note: null }],
  }]);
  expect(order.rows).toMatchObject([{ r: { ok: true, order_no: 1 } }]);

  // A second run changes nothing.
  await db.exec("reset role");
  await expect(db.exec(sql)).rejects.toThrow();
  await db.exec("rollback");
  expect((await db.query("select count(*)::int as n from products")).rows).toEqual([{ n: 109 }]);
});

test("add-combos.sql upgrades the database already in use", { timeout: 40_000 }, async () => {
  const sql = (await readFile("supabase/add-combos.sql", "utf8")).replace(/\r\n/g, "\n");
  expect(sql).toBe(buildCombosSql());
  const db = await PGlite.create("memory://");
  await db.exec(SUPABASE);
  for (const file of (await readdir("supabase/migrations")).sort().filter((f) => f < "20261224050000")) {
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  }
  await db.query("select seed_menu($1::jsonb)", [await readFile("data/menu.json", "utf8")]);
  expect((await db.exec(sql)).at(-1)!.rows).toEqual([{ combos: 5 }]);
  await db.exec("set role service_role");
  const { rows } = await db.query<{ m: { name: string; products: object[] }[] }>("select get_menu() as m");
  expect(rows[0].m[0]).toMatchObject({ name: "Комбота", products: [{ name: "Комбо Пържола и бира", combo: true, price_cents: 1290 }, {}, {}, {}, {}] });
  await db.exec("reset role");
  await expect(db.exec(sql)).rejects.toThrow();
  await db.exec("rollback");
  expect((await db.query("select count(*)::int as n from products where combo")).rows).toEqual([{ n: 5 }]);
});
