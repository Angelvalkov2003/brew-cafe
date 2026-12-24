import { expect, test, type Page } from "@playwright/test";
import jsQR from "jsqr";
import sharp from "sharp";
import { shot, signIn } from "./helpers";

async function decode(image: Buffer) {
  const { data, info } = await sharp(image).flatten({ background: "white" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
}
const tableRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByLabel(`Име на ${name}`, { exact: true }) });

/** Downloads a table's code, reads it like a phone would, and returns its path. */
async function scan(page: Page, name: string) {
  const href = await tableRow(page, name).getByRole("link", { name: "Свали" }).getAttribute("href");
  const url = new URL((await decode(await (await page.request.get(href!)).body()))!);
  expect(url.origin).toBe("https://brew.example");
  return url.pathname;
}

test("a scanned table fills in the order, and a replaced code stops at once", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await signIn(page, "/admin/tables");
  await shot(page, "tables");
  const path = await scan(page, "Маса 7");

  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await guest.newPage();
  await phone.goto(path);
  await expect(phone).toHaveURL(/\/menu$/);
  await expect(phone.getByRole("banner")).toContainText("Маса 7");
  const cookie = (await guest.cookies()).find((c) => c.name === "brew_table")!;
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.expires - Date.now() / 1000).toBeLessThanOrEqual(4 * 3600);

  await phone.getByRole("button", { name: "Добави Мляко с Нес" }).click();
  await phone.goto("/cart");
  await expect(phone.getByLabel("Маса 7")).toBeChecked();
  await phone.screenshot({ path: "test-results/shots/cart-table.png", fullPage: true });
  await phone.getByRole("button", { name: "Поръчай" }).click();
  await expect(phone.getByRole("heading", { name: "Приехме поръчката" })).toBeVisible();
  await expect(phone.getByRole("main")).toContainText("Маса 7");
  const bar = await page.context().newPage();
  await bar.goto("/bar");
  await expect(bar.getByRole("listitem").filter({ hasText: "Маса 7" })).toContainText("Мляко с Нес");

  // The guest is about to order again when the code is replaced.
  await phone.goto("/menu");
  await phone.getByRole("button", { name: "Добави Мляко с Нес" }).click();
  await phone.goto("/cart");
  await expect(phone.getByLabel("Маса 7")).toBeChecked();
  await tableRow(page, "Маса 7").getByRole("button", { name: "Нов код" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Смени кода" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await phone.getByRole("button", { name: "Поръчай" }).click();
  await expect(phone.getByText(/Масата вече не е запомнена/)).toBeVisible();
  await expect(phone.getByLabel("Къде седиш?")).toBeVisible();

  await phone.goto(path);
  await expect(phone.getByRole("heading", { name: "Този QR код вече не важи" })).toBeVisible();
  const fresh = await scan(page, "Маса 7");
  expect(fresh).not.toBe(path);
  await phone.goto(fresh);
  await expect(phone.getByRole("banner")).toContainText("Маса 7");
  await guest.close();
});

test("tables are added, switched off and removed; staff order for them", async ({ page, browser }) => {
  await signIn(page, "/admin/tables");
  await page.getByLabel("Нова маса").fill("Тераса 1");
  await page.getByRole("button", { name: "Добави" }).click();
  await expect(tableRow(page, "Тераса 1")).toBeVisible();
  const path = await scan(page, "Тераса 1");

  await page.goto("/admin/orders/new");
  await page.getByRole("button", { name: /Нескуик/ }).click();
  await page.getByLabel("Коя маса").selectOption("Тераса 1");
  await page.getByRole("button", { name: /Изпрати/ }).click();
  await expect(page.getByText(/е изпратена/)).toBeVisible();
  await page.goto("/admin/orders?search=Тераса");
  await expect(page.getByRole("main")).toContainText("Нескуик");

  await page.goto("/admin/tables");
  await tableRow(page, "Тераса 1").getByRole("button", { name: "Изключи" }).click();
  await expect(tableRow(page, "Тераса 1")).toContainText("Изключена");
  const guest = await (await browser.newContext()).newPage();
  for (const bad of [path, "/t/123", "/t/" + "0".repeat(32)]) {
    await guest.goto(bad);
    await expect(guest).toHaveURL(/\/qr-error$/);
  }
  await tableRow(page, "Тераса 1").getByRole("button", { name: "Изтрий" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Изтрий масата" }).click();
  await expect(tableRow(page, "Тераса 1")).toHaveCount(0);
});

test("every printed card scans to its own table", async ({ page }) => {
  await signIn(page, "/admin/tables/print");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Отпечатай" })).toBeHidden();
  const cards = page.getByRole("main").getByRole("listitem");
  const seen = new Set<string | undefined>();
  const total = await cards.count();
  expect(total).toBeGreaterThanOrEqual(10);
  for (let i = 0; i < total; i++) seen.add(await decode(await cards.nth(i).screenshot()));
  expect(seen.has(undefined)).toBe(false);
  expect(seen.size).toBe(total);
  await page.pdf({ path: "test-results/shots/print.pdf", format: "A4", printBackground: false, margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });
});

test("codes are downloadable only by staff", async ({ page }) => {
  expect((await page.request.get("/api/staff/tables/x/qr")).status()).toBe(401);
});
