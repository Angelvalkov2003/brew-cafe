import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { openLocalDb } from "@/lib/server/local-db";
import type { CreateOrderResult, MenuCategory, OrderStatus, StationOrders } from "@/lib/types";

let db: PGlite;
let menu: MenuCategory[];

async function call<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ r: T }>(`select ${sql} as r`, args)).rows[0].r;
}
const product = (name: string) => {
  const p = menu.flatMap((c) => c.products).find((x) => x.name === name);
  if (!p) throw new Error(name);
  return p;
};
const line = (name: string, quantity = 1, option?: string) => ({
  product_id: product(name).id,
  option_id: option ? product(name).options.find((o) => o.name === option)!.id : null,
  quantity,
  note: null,
});
const order = (items: object[], total: number, extra: object = {}) =>
  call<CreateOrderResult>("create_order($1::jsonb)", [
    {
      request_id: randomUUID(), source: "customer", device_id: randomUUID(), place_type: "text",
      place_label: "до прозореца", customer_name: null, age_confirmed: true,
      expected_total_cents: total, items, ...extra,
    },
  ]);
const count = (table: string) => call<number>(`(select count(*)::int from ${table})`);
const screen = (station: string) => call<StationOrders>("get_station_orders($1)", [station]);
const status = (token: string) => call<OrderStatus>("get_order_status($1)", [token]);

beforeAll(async () => {
  db = await openLocalDb("memory://");
});
beforeEach(async () => {
  await db.exec(`delete from orders; update settings set accepting_orders = true;
    update products set available = true`);
  menu = await call<MenuCategory[]>("get_menu()");
});

test("seeding again adds nothing and keeps edits", async () => {
  expect(await count("products")).toBe(104);
  expect(menu).toHaveLength(16);
  await db.exec("update products set price_cents = 999 where name = 'Мохито'");
  const source = (await import("@/data/menu.json")).default;
  expect(await call("seed_menu($1::jsonb)", [source])).toEqual({ added: 0, total: 104 });
  expect(await call("(select price_cents from products where name = 'Мохито')")).toBe(999);
  await db.exec("update products set price_cents = 600 where name = 'Мохито'");
});

test("food and drinks split into two parts with separate progress", async () => {
  const r = await order([line("Шопска салата", 2), line("Туборг")], 1330);
  if (!r.ok) throw new Error(r.error);

  const [kitchen, bar] = [await screen("kitchen"), await screen("bar")];
  expect(kitchen.open.map((c) => c.items.map((i) => [i.name, i.quantity]))).toEqual([[["Шопска салата", 2]]]);
  expect(bar.open.map((c) => c.items.map((i) => i.name))).toEqual([["Туборг"]]);

  const id = kitchen.open[0].order_id;
  expect(await call("set_part_done($1, 'kitchen', true)", [id])).toEqual({ ok: true });
  expect((await status(r.token)).parts.map((p) => [p.station, p.done])).toEqual([["kitchen", true], ["bar", false]]);
  expect((await screen("kitchen")).done).toHaveLength(1);
  expect((await screen("bar")).open).toHaveLength(1);

  await call("set_part_done($1, 'kitchen', false)", [id]);
  expect((await screen("kitchen")).open).toHaveLength(1);
});

test("one submission creates one order", async () => {
  const request_id = randomUUID();
  const first = await order([line("Капучино")], 250, { request_id });
  const second = await order([line("Капучино")], 250, { request_id });
  expect(first).toMatchObject({ ok: true, duplicate: false });
  expect(second).toMatchObject({ ok: true, duplicate: true, token: first.ok && first.token });
  expect(await count("orders")).toBe(1);
});

test("the database sets the price", async () => {
  const forged = { ...line("Капучино"), price_cents: 1, unit_price_cents: 1 };
  expect(await order([forged], 1)).toEqual({ ok: false, error: "price_changed", total_cents: 250 });
  expect(await count("orders")).toBe(0);
});

test("an option is required and carries its own price", async () => {
  expect(await order([line("Картофки")], 380)).toMatchObject({ ok: false, error: "option_required" });
  expect(await order([line("Картофки", 1, "уеджис")], 400)).toMatchObject({ ok: true });
  const foreign = { ...line("Картофки"), option_id: line("Фреш", 1, "портокал").option_id };
  expect(await order([foreign], 350)).toMatchObject({ ok: false, error: "unavailable" });
});

test("unavailable products are named and nothing is saved", async () => {
  await db.exec("update products set available = false where name = 'Луканка'");
  const r = await order([line("Луканка"), line("Капучино")], 550);
  expect(r).toMatchObject({ ok: false, error: "unavailable", items: [{ product_id: product("Луканка").id }] });
  expect(await count("orders")).toBe(0);
});

test("alcohol needs the age confirmation, soft drinks do not", async () => {
  const no = { age_confirmed: false };
  expect(await order([line("Мохито")], 600, no)).toMatchObject({ ok: false, error: "age_required" });
  expect(await order([line("Карлсберг без алкохол")], 280, no)).toMatchObject({ ok: true });
});

test("limits and the pause switch are enforced", async () => {
  expect(await order([line("Мед", 21)], 1050)).toMatchObject({ error: "invalid_quantity" });
  expect(await order([line("Мед", 20), line("Чай", 20), line("Матча", 11)], 7900)).toMatchObject({ error: "too_many_items" });
  expect(await order([], 0)).toMatchObject({ error: "empty" });
  await db.exec("update settings set accepting_orders = false");
  expect(await order([line("Чай")], 180)).toMatchObject({ error: "not_accepting" });
  expect(await count("orders")).toBe(0);
});

test("menu changes do not rewrite old orders", async () => {
  const r = await order([line("Чай")], 180);
  if (!r.ok) throw new Error(r.error);
  await db.exec("update products set name = 'Билков чай', price_cents = 300 where name = 'Чай'");
  const item = (await status(r.token)).parts[0].items[0];
  expect(item).toMatchObject({ name: "Чай", unit_price_cents: 180 });
  await db.exec("update products set name = 'Чай', price_cents = 180 where name = 'Билков чай'");
});

test("a cancelled order cannot be completed", async () => {
  await order([line("Чай")], 180);
  const id = (await screen("bar")).open[0].order_id;
  await db.exec("update orders set cancelled_at = now()");
  expect(await call("set_part_done($1, 'bar', true)", [id])).toMatchObject({ ok: false });
});

test.each(["anon", "authenticated"])("%s can reach no table and no function", async (role) => {
  const { rows: tables } = await db.query<{ n: string }>(
    "select tablename as n from pg_tables where schemaname = 'public'",
  );
  expect(tables).toHaveLength(10);
  const { rows: open } = await db.query(
    `select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege($1, p.oid, 'execute')`,
    [role],
  );
  expect(open).toEqual([]);
  await db.exec(`set role ${role}`);
  try {
    for (const { n } of tables) await expect(db.query(`select * from ${n}`)).rejects.toThrow(/permission denied/);
    await expect(db.query("select get_menu()")).rejects.toThrow(/permission denied/);
  } finally {
    await db.exec("reset role; set role service_role");
  }
});
