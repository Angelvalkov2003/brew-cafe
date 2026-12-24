import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { shot, signIn } from "./helpers";

/** A valid order body, built from the product ids a real cart holds. */
async function orderBody(page: Page) {
  await page.goto("/menu");
  await page.getByRole("button", { name: "Добави Капучино" }).click();
  const line = await page.evaluate(() => JSON.parse(localStorage.getItem("brew-cart-v1")!)[0]);
  return {
    request_id: randomUUID(),
    place: { type: "text", label: "маса 2" },
    age_confirmed: false,
    expected_total_cents: 250,
    items: [{ product_id: line.product_id, option_id: null, quantity: 1, note: null as string | null }],
  };
}
const own = { origin: "http://localhost:3100" };

test("food and drink travel from the menu to both screens and back", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /менюто/ }).click();
  await page.getByRole("button", { name: "Добави Шопска салата" }).click();
  await page.getByRole("button", { name: "Увеличи Шопска салата" }).click();
  await page.getByRole("button", { name: "Добави Туборг" }).click();
  await page.getByRole("button", { name: "Избери Картофки" }).click();
  await shot(page, "option");
  await page.getByRole("button", { name: /уеджис пикантни/ }).click();
  await shot(page, "menu");
  await page.getByRole("link", { name: /Количка \(4\)/ }).click();

  await page.getByLabel("Бележка към Шопска салата").fill("без лук");
  await page.getByLabel("Къде седиш?").fill("маса 4");
  await page.getByLabel(/навършени 18/).check();
  await expect(page.getByText(/17,30/)).toBeVisible();
  await page.screenshot({ path: "test-results/shots/cart.png", fullPage: true });
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByRole("heading", { name: "Приехме поръчката" })).toBeVisible();

  const staff = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: "bg-BG" });
  const kitchen = await staff.newPage();
  await signIn(kitchen, "/kitchen");
  const food = kitchen.getByRole("listitem").filter({ hasText: "маса 4" });
  await expect(food).toContainText("без лук");
  await expect(food).toContainText("уеджис пикантни");
  await expect(food).not.toContainText("Туборг");
  await shot(kitchen, "kitchen");

  const bar = await staff.newPage();
  await bar.goto("/bar");
  const drinks = bar.getByRole("listitem").filter({ hasText: "маса 4" });
  await expect(drinks).toContainText("Туборг");
  await expect(drinks).not.toContainText("Шопска");

  await food.getByRole("button", { name: "Изпълнена" }).click();
  await expect(food).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Част от поръчката е готова" })).toBeVisible({ timeout: 15_000 });
  await shot(page, "status");

  await kitchen.getByRole("button", { name: "Изпълнени" }).click();
  await food.getByRole("button", { name: "Върни в чакащи" }).click();
  await kitchen.getByRole("button", { name: /Чакащи/ }).click();
  await food.getByRole("button", { name: "Изпълнена" }).click();
  await drinks.getByRole("button", { name: "Изпълнена" }).click();
  await expect(page.getByRole("heading", { name: "Поръчката е готова" })).toBeVisible({ timeout: 15_000 });
  await staff.close();
});

test("a new order appears without reloading, and lost connection is shown", async ({ page, browser }) => {
  const staff = await browser.newContext();
  const bar = await staff.newPage();
  await signIn(bar, "/bar");
  const body = await orderBody(page);
  body.place.label = "на терасата";
  expect((await page.request.post("/api/orders", { data: body, headers: own })).status()).toBe(200);
  await expect(bar.getByText("на терасата")).toBeVisible({ timeout: 12_000 });

  await staff.setOffline(true);
  await expect(bar.getByText(/Няма връзка/)).toBeVisible({ timeout: 12_000 });
  await staff.setOffline(false);
  await expect(bar.getByText(/Няма връзка/)).toBeHidden({ timeout: 12_000 });
  await staff.close();
});

test("a lost reply keeps the cart, and retrying does not order twice", async ({ page }) => {
  await page.goto("/menu");
  await page.getByRole("button", { name: "Добави Матча" }).click();
  await page.goto("/cart");
  await page.getByLabel("Ще я взема от бара").check();
  await page.getByLabel("Име за поръчката").fill("Ани");
  // The order reaches the server but the phone never hears back.
  let reply: { token: string } | undefined;
  await page.route("**/api/orders", async (route) => {
    reply = await (await route.fetch()).json();
    await route.abort();
  });
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByText(/Няма връзка/)).toBeVisible();
  await page.unroute("**/api/orders");
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page).toHaveURL(new RegExp(`/order/${reply!.token}$`));
  await page.goto("/cart");
  await expect(page.getByText("Количката е празна")).toBeVisible();
});

test("things added after a lost reply are kept, not swallowed", async ({ page }) => {
  await page.goto("/menu");
  await page.getByRole("button", { name: "Добави Матча" }).click();
  await page.goto("/cart");
  await page.getByLabel("Ще я взема от бара").check();
  await page.getByLabel("Име за поръчката").fill("Ива");
  await page.route("**/api/orders", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByText(/Няма връзка/)).toBeVisible();
  await page.unroute("**/api/orders");
  await page.getByRole("button", { name: "Увеличи Матча" }).click();
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByText(/Предишната ти поръчка № \d+ е приета/)).toBeVisible();
  await page.getByRole("button", { name: "Намали Матча" }).click();
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByRole("heading", { name: "Приехме поръчката" })).toBeVisible();
});

test("the server rejects duplicates, forged prices and foreign requests", async ({ page }) => {
  const body = await orderBody(page);
  const send = (data: object, headers = own) => page.request.post("/api/orders", { data, headers });

  const replies = await Promise.all([1, 2, 3, 4].map(async () => (await send(body)).json()));
  expect(new Set(replies.map((r) => r.token)).size).toBe(1);
  expect(replies.filter((r) => !r.duplicate)).toHaveLength(1);

  const cheap = await send({ ...body, request_id: randomUUID(), expected_total_cents: 1 });
  expect(await cheap.json()).toEqual({ ok: false, error: "price_changed", total_cents: 250 });
  expect((await send({ ...body, request_id: randomUUID() }, { origin: "https://evil.example" })).status()).toBe(400);
  const fake = { ...body, request_id: randomUUID(), place: { type: "table", table_id: randomUUID() } };
  expect(await (await send(fake)).json()).toMatchObject({ ok: false, error: "table_expired" });
  const long = { ...body.items[0], note: "x".repeat(201) };
  expect((await send({ ...body, request_id: randomUUID(), items: [long] })).status()).toBe(400);
});

test("staff pages and data are closed without a session", async ({ page }) => {
  for (const path of ["/kitchen", "/bar"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
  expect((await page.request.get("/api/staff/orders?station=bar")).status()).toBe(401);
  const part = { order_id: randomUUID(), station: "bar", action: "done" };
  expect((await page.request.post("/api/staff/orders/part", { data: part, headers: own })).status()).toBe(401);
  await page.context().addCookies([{ name: "brew_staff", value: "eyJhbGciOiJub25lIn0.eyJyb2xlIjoic3RhZmYifQ.", url: own.origin }]);
  expect((await page.request.get("/api/staff/orders?station=bar")).status()).toBe(401);

  await page.goto("/login?next=https://evil.example");
  await page.getByLabel("Парола").fill("wrong");
  await page.getByRole("button", { name: "Влез" }).click();
  await expect(page.getByText("Грешна парола.")).toBeVisible();
  await page.getByLabel("Парола").fill("e2e-only-password");
  await page.getByRole("button", { name: "Влез" }).click();
  await expect(page).toHaveURL(/localhost:3100\/admin\/orders$/);
  expect((await page.request.get("/order/" + "0".repeat(32))).status()).toBe(404);
});
