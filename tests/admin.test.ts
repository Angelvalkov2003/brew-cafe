import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { openLocalDb } from "@/lib/server/local-db";
import type { AdminCategory, AdminOrders, MenuCategory, StationOrders } from "@/lib/types";

let db: PGlite;

async function call<T = { ok: boolean; error?: string }>(sql: string, args: unknown[] = []) {
  return (await db.query<{ r: T }>(`select ${sql} as r`, args)).rows[0].r;
}
const adminMenu = () => call<AdminCategory[]>("get_admin_menu()");
const publicMenu = () => call<MenuCategory[]>("get_menu()");
async function find(name: string) {
  const p = (await adminMenu()).flatMap((c) => c.products).find((x) => x.name === name);
  if (!p) throw new Error(name);
  return p;
}
async function place(name: string, label = "маса 1", request_id = randomUUID()) {
  const p = await find(name);
  const r = await call<{ ok: boolean; token: string }>("create_order($1::jsonb)", [{
    request_id, source: "staff", place_type: "text", place_label: label,
    items: [{ product_id: p.id, option_id: null, quantity: 1, note: null }],
  }]);
  expect(r.ok).toBe(true);
  return (await db.query<{ id: string }>("select id from orders where request_id = $1", [request_id])).rows[0].id;
}
const orders = (filter: object = {}) => call<AdminOrders>("get_orders($1::jsonb)", [{ offset: 0, ...filter }]);
const screen = (s: string) => call<StationOrders>("get_station_orders($1)", [s]);
const age = (id: string, interval: string) =>
  db.query("update orders set created_at = now() - $2::interval where id = $1", [id, interval]);

beforeAll(async () => {
  db = await openLocalDb("memory://");
});
beforeEach(async () => {
  await db.exec("delete from orders");
});

test("a product is created, edited and reaches the public menu", async () => {
  const [category] = await adminMenu();
  const base = {
    category_id: category.id, name: "Айрян", amount: "300 мл", description: null, allergens: "мляко",
    price_cents: 150, station: "bar", image_path: "a.webp", promoted: true, available: true,
    visible: true, contains_alcohol: false, sort_order: null, review_note: null,
    options: [{ id: null, name: "солен", price_cents: 150, available: true },
              { id: null, name: "с мента", price_cents: 170, available: true }],
  };
  const { id } = await call<{ id: string }>("save_product($1::jsonb)", [base]);
  let saved = await find("Айрян");
  expect(saved).toMatchObject({ id, sort_order: 13, options: [{ name: "солен" }, { name: "с мента" }] });

  const keep = saved.options[1];
  const edit = { ...base, id, version: saved.version, price_cents: 200, image_path: "b.webp", sort_order: 1,
    options: [{ ...keep, price_cents: 190 }, { id: null, name: "малина", price_cents: 200, available: true }] };
  expect(await call("save_product($1::jsonb)", [edit])).toMatchObject({ ok: true, replaced_image: "a.webp" });
  saved = await find("Айрян");
  expect(saved.options).toMatchObject([{ id: keep.id, price_cents: 190 }, { name: "малина" }]);
  // The same form again is out of date now, and must not touch the photo.
  expect(await call("save_product($1::jsonb)", [{ ...edit, image_path: "a.webp" }])).toEqual({ ok: false, error: "changed" });
  expect(await find("Айрян")).toMatchObject({ image_path: "b.webp" });
  await call("set_product_flag($1, 'available', false)", [id]);
  expect(await call("save_product($1::jsonb)", [{ ...edit, version: saved.version }])).toMatchObject({ error: "changed" });
  await call("set_product_flag($1, 'available', true)", [id]);
  const { version } = await find("Айрян");
  expect(await call("save_product($1::jsonb)", [{ ...edit, version }])).toMatchObject({ ok: true, replaced_image: null });
  expect((await publicMenu())[0].products.find((p) => p.id === id)).toMatchObject({ promoted: true, image_path: "b.webp" });

  await call("set_product_flag($1, 'visible', false)", [id]);
  expect((await publicMenu())[0].products.find((p) => p.id === id)).toBeUndefined();
  expect(await call("save_product($1::jsonb)", [{ ...edit, id: randomUUID() }])).toMatchObject({ error: "not_found" });
  expect(await call("save_product($1::jsonb)", [{ ...edit, category_id: randomUUID() }])).toMatchObject({ error: "category_not_found" });
});

test("a flag changes only itself, and unknown flags change nothing", async () => {
  const before = await find("Чай");
  await call("set_product_flag($1, 'promoted', true)", [before.id]);
  expect(await find("Чай")).toEqual({ ...before, promoted: true, version: before.version + 1 });
  expect(await call("set_product_flag($1, 'price_cents', false)", [before.id])).toEqual({ ok: false });
});

test("categories are added, moved, protected and removed", async () => {
  const names = async () => (await adminMenu()).map((c) => c.name);
  const start = await names();
  expect(await call("save_category(null, 'Закуски', true)")).toEqual({ ok: true });
  expect(await call("save_category(null, 'закуски', true)")).toMatchObject({ error: "name_taken" });
  const added = (await adminMenu()).at(-1)!;
  await call("move_category($1, -1)", [added.id]);
  expect(await names()).toEqual([...start.slice(0, -1), "Закуски", start.at(-1)]);
  await call("move_category($1, 1)", [added.id]);
  expect(await call("move_category($1, 1)", [added.id])).toEqual({ ok: false });
  expect(await names()).toEqual([...start, "Закуски"]);
  expect(await call("delete_category($1)", [(await adminMenu())[0].id])).toMatchObject({ error: "not_empty" });
  expect(await call("delete_category($1)", [added.id])).toEqual({ ok: true });
  expect(await names()).toEqual(start);
});

test("cleanup removes only orders older than a month, with their contents", async () => {
  const [old, recent, today] = [await place("Чай"), await place("Матча"), await place("Луканка")];
  await age(old, "2 months");
  await age(recent, "27 days");
  expect(await call("count_old_orders()")).toMatchObject({ count: 1 });
  expect(await call("delete_old_orders()")).toEqual({ ok: true, deleted: 1 });
  const left = (await db.query<{ id: string }>("select id from orders")).rows.map((r) => r.id);
  expect(left.sort()).toEqual([recent, today].sort());
  for (const table of ["order_parts", "order_items"]) {
    expect(await call(`(select count(*)::int from ${table})`)).toBe(2);
    expect(await call(`(select count(*)::int from ${table} where order_id = $1)`, [old])).toBe(0);
  }
  expect(await call("(select count(*)::int from products)")).toBeGreaterThanOrEqual(104);
  expect(await call("count_old_orders()")).toEqual({ count: 0, oldest: null, newest: null });
});

test("a cancelled order stays on the screen until it is seen", async () => {
  const id = await place("Чай");
  expect(await call("dismiss_cancelled($1, 'bar')", [id])).toEqual({ ok: false });
  await call("cancel_order($1)", [id]);
  expect((await screen("bar")).open).toMatchObject([{ order_id: id, cancelled: true }]);
  expect(await call("set_part_done($1, 'bar', true)", [id])).toMatchObject({ ok: false });
  await call("dismiss_cancelled($1, 'bar')", [id]);
  expect((await screen("bar")).open).toEqual([]);
  expect((await orders({ status: "cancelled" })).orders).toHaveLength(1);
});

test("orders are found by status, place, number and day", async () => {
  const a = await place("Чай", "Тераса 5");
  const b = await place("Чай", "маса 100%");
  await call("set_part_done($1, 'bar', true)", [a]);
  const ids = async (f: object) => (await orders(f)).orders.map((o) => o.id);
  expect(await ids({})).toHaveLength(2);
  expect(await ids({ status: "done" })).toEqual([a]);
  expect(await ids({ status: "new" })).toEqual([b]);
  expect(await ids({ search: "тераса" })).toEqual([a]);
  expect(await ids({ search: "%" })).toEqual([b]);
  const no = (await orders({ search: "тераса" })).orders[0].order_no;
  expect(await ids({ search: String(no) })).toContain(a);
  expect(await ids({ day: "2020-01-01" })).toEqual([]);
  expect(await orders({ offset: 50 })).toEqual({ total: 2, orders: [] });
});

test("staff can order while the site is paused", async () => {
  await call("set_accepting_orders(false)");
  expect(await call("get_accepting_orders()")).toBe(false);
  await place("Мохито");
  await call("set_accepting_orders(true)");
});

test("renaming keeps the current switch, switching keeps the current name", async () => {
  const [{ id }] = await adminMenu();
  await call("save_category($1, null, false)", [id]);
  await call("save_category($1, 'Топли', null)", [id]);
  expect((await adminMenu())[0]).toMatchObject({ name: "Топли", visible: false });
  await call("save_category($1, 'Топли напитки', true)", [id]);
  const [table] = await call<{ id: string }[]>("get_tables()");
  await call("save_table($1, null, false)", [table.id]);
  await call("save_table($1, 'Ложа', null)", [table.id]);
  expect((await call<object[]>("get_tables()"))[0]).toMatchObject({ name: "Ложа", active: false });
});

test("a combo has one price, and each screen gets its own part", async () => {
  const [category] = await adminMenu();
  const combo = {
    category_id: category.id, name: "Комбо проба", amount: null, description: null, allergens: null, price_cents: 890,
    station: "both", kitchen_part: "Клуб сандвич", bar_part: "Лимонада", combo: true, image_path: "c.webp",
    promoted: false, available: true, visible: true, contains_alcohol: false, sort_order: null, review_note: null, options: [],
  };
  await expect(call("save_product($1::jsonb)", [{ ...combo, bar_part: null }])).rejects.toThrow();
  const { id } = await call<{ id: string }>("save_product($1::jsonb)", [combo]);
  expect((await publicMenu())[0].products.find((p) => p.id === id)).toMatchObject({ combo: true, price_cents: 890 });
  const order = { request_id: randomUUID(), source: "customer", place_type: "text", place_label: "комбо", age_confirmed: false,
    items: [{ product_id: id, option_id: null, quantity: 2, note: "без лук" }] };
  expect(await call("create_order($1::jsonb)", [{ ...order, expected_total_cents: 890 }])).toMatchObject({ error: "price_changed", total_cents: 1780 });
  const { token } = await call<{ token: string }>("create_order($1::jsonb)", [{ ...order, expected_total_cents: 1780 }]);
  const status = await call<{ total_cents: number; parts: object[] }>("get_order_status($1)", [token]);
  expect(status).toMatchObject({
    total_cents: 1780,
    parts: [
      { station: "kitchen", items: [{ name: "Комбо проба", option_name: "Клуб сандвич", quantity: 2, unit_price_cents: 890, note: "без лук" }] },
      { station: "bar", items: [{ name: "Комбо проба", option_name: "Лимонада", quantity: 2, unit_price_cents: 0 }] },
    ],
  });
});
