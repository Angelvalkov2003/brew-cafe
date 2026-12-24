import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";
import type { MenuCategory } from "@/lib/types";
import { signIn } from "./helpers";

// These listen to one shared bar screen, so they take turns.
test.describe.configure({ mode: "serial" });

const own = { origin: "http://localhost:3100" };

/** Records beeps and screen locks instead of trusting that a headless browser makes them. */
async function listenIn(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { beeps: number[]; locks: number };
    w.beeps = [];
    w.locks = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      w.beeps.push(this.frequency.value);
      return start.call(this, when);
    };
    Object.defineProperty(navigator, "wakeLock", {
      value: { request: async () => (w.locks++, Object.assign(new EventTarget(), { released: false, release: async () => {} })) },
    });
  });
}
const beeps = (page: Page) => page.evaluate(() => (window as unknown as { beeps: number[] }).beeps.splice(0));

async function staffOrder(page: Page, name: string, place: string) {
  await page.goto("/admin/orders/new");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Търси продукт").fill(name);
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.getByLabel("Друго място").check();
  await page.getByLabel("Място", { exact: true }).fill(place);
  await page.getByRole("button", { name: /Изпрати/ }).click();
  await expect(page.getByText(/е изпратена/)).toBeVisible();
}

test("a signal brings the order within a second or two, with sound", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1180, height: 800 } });
  await listenIn(context);
  const bar = await context.newPage();
  // Answers like Supabase Realtime.
  let socket: WebSocketRoute | undefined;
  let topic = "";
  await bar.routeWebSocket(/localhost:3999/, (ws) => {
    ws.onMessage((raw) => {
      const [joinRef, ref, name, event] = JSON.parse(String(raw));
      if (event === "phx_join") {
        socket = ws;
        topic = name;
      }
      ws.send(JSON.stringify([joinRef, ref, name, "phx_reply", { status: "ok", response: {} }]));
    });
  });
  const signal = () => socket!.send(JSON.stringify([null, null, topic, "broadcast", { type: "broadcast", event: "changed", payload: {} }]));

  await signIn(bar, "/bar");
  await expect.poll(() => topic).toMatch(/^realtime:[0-9a-f]{32}$/);
  await bar.getByRole("button", { name: /Започни смяна/ }).click();
  await expect(bar.getByRole("button", { name: "Пробен звук" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /Започни смяна/ })).toBeHidden();
  expect((await beeps(bar)).length).toBeGreaterThan(0);
  expect(await bar.evaluate(() => (window as unknown as { locks: number }).locks)).toBe(1);
  await bar.waitForTimeout(6_000);

  let loads = 0;
  bar.on("request", (r) => r.url().includes("/api/staff/orders?") && loads++);
  const admin = await context.newPage();
  await staffOrder(admin, "Цитронада", "сигнална");
  // With signals on, nothing is asked every five seconds any more.
  await bar.waitForTimeout(1_000);
  await expect(bar.getByText("сигнална")).toBeHidden();
  const sent = Date.now();
  signal();
  await expect(bar.getByText("сигнална")).toBeVisible();
  expect(Date.now() - sent).toBeLessThan(2_500);
  expect((await beeps(bar))[0]).toBe(880);

  // A flood of signals costs about one request a second, and no sound.
  loads = 0;
  for (let i = 0; i < 100; i++) signal();
  await bar.waitForTimeout(2_500);
  expect(loads).toBeLessThanOrEqual(3);
  expect(await beeps(bar)).toEqual([]);

  // Cancelling sounds different. Taking a finished order back is silent.
  const card = bar.getByRole("listitem").filter({ hasText: "сигнална" });
  await card.getByRole("button", { name: "Изпълнена" }).click();
  await bar.getByRole("button", { name: "Изпълнени" }).click();
  await card.getByRole("button", { name: "Върни в чакащи" }).click();
  await bar.getByRole("button", { name: /Чакащи/ }).click();
  await expect(card).toBeVisible();
  expect(await beeps(bar)).toEqual([]);
  await admin.goto("/admin/orders?search=сигнална");
  await admin.getByRole("button", { name: "Откажи" }).click();
  await admin.locator("dialog[open]").getByRole("button", { name: /Откажи/ }).click();
  await expect(admin.getByText("Отказана", { exact: true }).last()).toBeVisible();
  signal();
  await expect(bar.getByText("ОТКАЗАНА")).toBeVisible();
  expect((await beeps(bar))[0]).toBe(660);
  await context.close();
});

test("after a break in the connection no order is missing", async ({ browser }) => {
  const context = await browser.newContext();
  await listenIn(context);
  const bar = await context.newPage();
  await signIn(bar, "/bar");
  await bar.getByRole("button", { name: /Започни смяна/ }).click();
  await expect(bar.getByRole("button", { name: "Пробен звук" })).toBeVisible();
  await beeps(bar);

  const other = await browser.newContext();
  const admin = await other.newPage();
  await signIn(admin, "/admin/orders/new");
  await context.setOffline(true);
  await staffOrder(admin, "Фрапе", "прекъсване едно");
  await staffOrder(admin, "Айс Лате", "прекъсване две");
  await expect(bar.getByText(/Няма връзка/)).toBeVisible();
  // Nobody may be looking at the screen, so the break is heard too.
  await expect.poll(async () => (await beeps(bar)).includes(330)).toBe(true);
  await context.setOffline(false);
  await expect(bar.getByText("прекъсване едно")).toBeVisible();
  await expect(bar.getByText("прекъсване две")).toBeVisible();
  await expect(bar.getByText(/Няма връзка/)).toBeHidden();
  expect((await beeps(bar))[0]).toBe(880);
  await context.close();
  await other.close();
});

test("one phone cannot flood the kitchen", async ({ browser }) => {
  const staff = await browser.newContext();
  const tables = await staff.newPage();
  await signIn(tables, "/admin/tables/print");
  await tables.goto("/admin/tables");
  const href = await tables.getByRole("listitem").filter({ has: tables.getByLabel("Име на Маса 9", { exact: true }) })
    .getByRole("link", { name: "Свали" }).getAttribute("href");
  const jsQR = (await import("jsqr")).default;
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(await (await tables.request.get(href!)).body()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const path = new URL(jsQR(new Uint8ClampedArray(data), info.width, info.height)!.data).pathname;

  const guest = await browser.newContext();
  const phone = await guest.newPage();
  await phone.goto(path);
  await phone.getByRole("button", { name: "Добави Нескафе 3в1" }).click();
  const line = await phone.evaluate(() => JSON.parse(localStorage.getItem("brew-cart-v1")!)[0] as MenuCategory["products"][0] & { product_id: string });
  const table_id = href!.split("/").at(-2);
  const send = () =>
    phone.request.post("/api/orders", {
      headers: own,
      data: {
        request_id: randomUUID(), place: { type: "table", table_id }, age_confirmed: false, expected_total_cents: 150,
        items: [{ product_id: line.product_id, option_id: null, quantity: 1, note: null }],
      },
    });
  for (let i = 0; i < 4; i++) expect((await send()).status()).toBe(200);
  expect((await send()).status()).toBe(429);
  await phone.goto("/cart");
  await phone.getByRole("button", { name: "Поръчай" }).click();
  await expect(phone.getByText(/Дойдоха много поръчки/)).toBeVisible();
  await expect(phone.getByRole("main")).toContainText("Нескафе 3в1");
  await guest.close();
  await staff.close();
});

test("guessing the password is stopped, other addresses are not", async ({ browser }) => {
  const attempt = async (page: Page, password: string) => {
    await page.getByLabel("Парола").fill(password);
    await page.getByRole("button", { name: "Влез" }).click();
    await expect(page.getByRole("button", { name: "Влез" })).toBeEnabled();
  };
  const bad = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.9" } });
  const page = await bad.newPage();
  await page.goto("/login");
  for (let i = 0; i < 10; i++) await attempt(page, `wrong-${i}`);
  await expect(page.getByText("Грешна парола.")).toBeVisible();
  await attempt(page, "e2e-only-password");
  await expect(page.getByText(/Твърде много грешни опити/)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  // A tablet that has signed in before is counted apart from the guests on its Wi-Fi.
  const tablet = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.11" } });
  const till = await tablet.newPage();
  await signIn(till, "/bar");
  await tablet.setExtraHTTPHeaders({ "x-real-ip": "203.0.113.9" });
  await tablet.clearCookies({ name: "brew_staff" });
  await signIn(till, "/bar");
  await tablet.close();

  const good = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.10" } });
  await signIn(await good.newPage(), "/admin/orders");
  await bad.close();
  await good.close();
});

test("an older slow reply never hides a newer order", async ({ page }) => {
  await signIn(page, "/bar");
  await page.waitForLoadState("networkidle");
  const card = (n: number) => ({ order_id: randomUUID(), order_no: n, place_type: "text", place_label: `бавна ${n}`, customer_name: null, created_at: new Date().toISOString(), done_at: null, cancelled: false, items: [] });
  let calls = 0;
  await page.route("**/api/staff/orders?*", async (route) => {
    const n = ++calls;
    if (n === 1) await new Promise((r) => setTimeout(r, 3_000));
    await route.fulfill({ json: { now: new Date().toISOString(), open: n === 1 ? [] : [card(900)], done: [] } }).catch(() => {});
  });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    setTimeout(() => window.dispatchEvent(new Event("online")), 300);
  });
  await expect(page.getByText("бавна 900")).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(250);
    await expect(page.getByText("бавна 900")).toBeVisible({ timeout: 1 });
  }
});

test("the order list survives a lost connection", async ({ page }) => {
  test.setTimeout(80_000);
  await signIn(page, "/admin/orders");
  await page.waitForLoadState("networkidle");
  await page.context().setOffline(true);
  await page.waitForTimeout(18_000);
  await expect(page.getByRole("heading", { name: "Поръчки", exact: true })).toBeVisible();
  await page.context().setOffline(false);
  await expect(page).toHaveURL(/\/admin\/orders$/);
});

test("pages refuse to be framed", async ({ request }) => {
  const headers = (await request.get("/login")).headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
});
