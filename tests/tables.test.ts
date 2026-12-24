import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, expect, test } from "vitest";
import { openLocalDb } from "@/lib/server/local-db";
import type { AdminOrders, MenuCategory, VenueTable } from "@/lib/types";

let db: PGlite;

async function call<T = { ok: boolean; error?: string }>(sql: string, args: unknown[] = []) {
  return (await db.query<{ r: T }>(`select ${sql} as r`, args)).rows[0].r;
}
const tables = () => call<VenueTable[]>("get_tables()");
const byCode = (code: string) => call<{ id: string; name: string } | null>("get_table_by_code($1)", [code]);
async function order(table_id: string) {
  const tea = (await call<MenuCategory[]>("get_menu()"))[0].products.find((p) => p.name === "Чай")!;
  return call("create_order($1::jsonb)", [{
    request_id: randomUUID(), source: "customer", place_type: "table", table_id,
    place_label: "Маса 999", age_confirmed: false, expected_total_cents: 180,
    items: [{ product_id: tea.id, option_id: null, quantity: 1, note: null }],
  }]);
}

beforeAll(async () => {
  db = await openLocalDb("memory://");
});

test("ten tables start with different random codes", async () => {
  const all = await tables();
  expect(all.map((t) => t.name)).toEqual(Array.from({ length: 10 }, (_, i) => `Маса ${i + 1}`));
  expect(new Set(all.map((t) => t.code)).size).toBe(10);
  for (const t of all) expect(t.code).toMatch(/^[0-9a-f]{32}$/);
  expect(await byCode(all[3].code)).toEqual({ id: all[3].id, name: "Маса 4" });
});

test("a replaced or switched-off code stops working, others do not", async () => {
  const [a, b, c] = await tables();
  await call("replace_table_code($1)", [a.id]);
  expect(await byCode(a.code)).toBeNull();
  expect(await byCode((await tables())[0].code)).toMatchObject({ id: a.id });
  await call("save_table($1, $2, false)", [b.id, b.name]);
  expect(await byCode(b.code)).toBeNull();
  expect(await order(b.id)).toMatchObject({ ok: false, error: "invalid_table" });
  expect(await byCode(c.code)).toMatchObject({ id: c.id });
});

test("the database names the table, and orders outlive it", async () => {
  const table = (await tables())[4];
  expect(await order(table.id)).toMatchObject({ ok: true });
  expect(await call("save_table($1, 'Тераса', true)", [table.id])).toEqual({ ok: true });
  expect(await call("save_table(null, 'тераса', true)")).toMatchObject({ error: "table_name_taken" });
  expect(await call("delete_table($1)", [table.id])).toEqual({ ok: true });
  const { orders } = await call<AdminOrders>("get_orders($1::jsonb)", [{ offset: 0 }]);
  expect(orders).toMatchObject([{ place_type: "table", place_label: "Маса 5" }]);
});
