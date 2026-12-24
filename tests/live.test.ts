import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, expect, test } from "vitest";
import { openLocalDb } from "@/lib/server/local-db";
import type { MenuCategory, StationOrders, VenueTable } from "@/lib/types";

let db: PGlite;
let tea: string;

async function call<T>(sql: string, args: unknown[] = []) {
  return (await db.query<{ r: T }>(`select ${sql} as r`, args)).rows[0].r;
}
type Reply = { ok: boolean; error?: string; duplicate?: boolean };
const order = (fields: object) =>
  call<Reply>("create_order($1::jsonb)", [{
    request_id: randomUUID(), source: "customer", device_id: randomUUID(), place_type: "text", place_label: "терасата",
    age_confirmed: false, expected_total_cents: 180,
    items: [{ product_id: tea, option_id: null, quantity: 1, note: null }], ...fields,
  }]);
const admin = async (sql: string) => {
  await db.exec(`reset role; ${sql}; set role service_role;`);
};

beforeEach(async () => {
  db = await openLocalDb("memory://");
  tea = (await call<MenuCategory[]>("get_menu()"))[0].products.find((p) => p.name === "Чай")!.id;
});

test("one phone: four orders in five minutes, a repeat is not a new one", async () => {
  const device_id = randomUUID();
  const request_id = randomUUID();
  expect(await order({ device_id, request_id })).toMatchObject({ ok: true });
  for (let i = 0; i < 3; i++) expect(await order({ device_id })).toMatchObject({ ok: true });
  expect(await order({ device_id })).toEqual({ ok: false, error: "too_many_orders" });
  expect(await order({ device_id, request_id })).toMatchObject({ ok: true, duplicate: true });
  expect(await order({})).toMatchObject({ ok: true });
  await admin("update orders set created_at = created_at - interval '6 minutes'");
  expect(await order({ device_id })).toMatchObject({ ok: true });
});

test("a changed cart after a lost reply is never swallowed", async () => {
  const request_id = randomUUID();
  const first = await order({ request_id });
  expect(await order({ request_id })).toMatchObject({ ok: true, duplicate: true });
  // Age and shown total are not what was ordered.
  expect(await order({ request_id, age_confirmed: true })).toMatchObject({ ok: true, duplicate: true });
  const two = [{ product_id: tea, option_id: null, quantity: 2, note: null }];
  expect(await order({ request_id, items: two, expected_total_cents: 360 })).toMatchObject({ ok: false, error: "already_sent", token: (first as { token?: string }).token, order_no: 1 });
  expect(await order({ request_id, place_label: "вътре" })).toMatchObject({ error: "already_sent" });
  // The same cart another day is a new wish, not a retry.
  await admin("update orders set created_at = created_at - interval '1 day'");
  expect(await order({ request_id })).toMatchObject({ error: "already_sent" });
});

test("one table: eight; without a table: ten for the venue; staff: no limit", async () => {
  const [a, b] = await call<VenueTable[]>("get_tables()");
  const at = (t: VenueTable) => order({ place_type: "table", table_id: t.id });
  for (let i = 0; i < 8; i++) expect(await at(a)).toMatchObject({ ok: true });
  expect(await at(a)).toMatchObject({ error: "too_many_orders" });
  expect(await at(b)).toMatchObject({ ok: true });
  for (let i = 0; i < 10; i++) expect(await order({})).toMatchObject({ ok: true });
  expect(await order({ place_type: "bar", customer_name: "Ани" })).toMatchObject({ error: "too_many_orders" });
  expect(await at(b)).toMatchObject({ ok: true });
  for (let i = 0; i < 12; i++) expect(await order({ source: "staff" })).toMatchObject({ ok: true });
});

test("ten sign-in attempts per address, then a 15 minute wait", async () => {
  const begin = (address: string) => call<boolean>("begin_login($1)", [address]);
  for (let i = 0; i < 10; i++) expect(await begin("a")).toBe(true);
  expect(await begin("a")).toBe(false);
  expect(await begin("b")).toBe(true);
  await admin("update login_attempts set created_at = created_at - interval '16 minutes'");
  expect(await begin("a")).toBe(true);
  for (let i = 0; i < 9; i++) await begin("a");
  await db.query("select clear_login('a')");
  expect(await begin("a")).toBe(true);
});

test("every change signals once, without order data, and a failing signal stops nothing", async () => {
  // Stands in for Supabase Realtime; the server's role gets no rights on it.
  await admin(`
    create schema realtime;
    create table realtime.sent (payload jsonb, event text, topic text, private boolean);
    create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
    returns void language sql as 'insert into realtime.sent values ($1, $2, $3, $4)'`);
  const topic = await call<string>("get_signal_topic()");
  const sent = async () => {
    await db.exec("reset role");
    const { rows } = await db.query("select * from realtime.sent");
    await db.exec("delete from realtime.sent; set role service_role");
    return rows;
  };
  const signal = { payload: {}, event: "changed", topic, private: false };

  expect(await order({})).toMatchObject({ ok: true });
  expect(await sent()).toEqual([signal]);
  const [card] = (await call<StationOrders>("get_station_orders('bar')")).open;
  await call("set_part_done($1, 'bar', true)", [card.order_id]);
  expect(await sent()).toEqual([signal]);
  await call("set_part_done($1, 'bar', false)", [card.order_id]);
  await sent();
  await call("cancel_order($1)", [card.order_id]);
  expect(await sent()).toEqual([signal]);

  await admin("create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language plpgsql as 'begin raise exception ''down''; end'");
  expect(await order({})).toMatchObject({ ok: true });
});

test("addresses are grouped for the sign-in limit", async () => {
  const { addressGroup } = await import("@/lib/address");
  expect(addressGroup("203.0.113.9")).toBe("203.0.113.9");
  expect(addressGroup("::ffff:203.0.113.9")).toBe("203.0.113.9");
  expect(addressGroup("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
  expect(addressGroup("2001:0db8:1:2::9")).toBe("2001:db8:1:2");
  expect(addressGroup("::1")).toBe("0:0:0:0");
});
