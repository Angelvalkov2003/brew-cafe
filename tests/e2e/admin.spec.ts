import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { shot, signIn } from "./helpers";

test.use({ viewport: { width: 1180, height: 900 } });

const phonePhoto = () =>
  sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#b5532a" } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();

test("price, photo and options change in the menu at once; old orders keep their price", async ({ page }) => {
  await signIn(page, "/admin/orders/new");
  await page.getByLabel("Търси продукт").fill("кюфте");
  await page.getByRole("button", { name: /Кюфте/ }).click();
  await page.getByLabel("Друго място").check();
  await page.getByLabel("Място", { exact: true }).fill("маса кюфте");
  await page.getByRole("button", { name: /Изпрати/ }).click();
  await expect(page.getByText(/е изпратена/)).toBeVisible();

  await page.goto("/admin/products");
  await page.getByLabel("Търси по име").fill("кюфте");
  await page.getByLabel("Промотиран: Кюфте").check();
  await expect(page.getByText(/Промотиран, но без снимка/)).toBeVisible();
  await page.getByRole("link", { name: "Кюфте" }).click();
  await page.getByLabel("Цена в евро").fill("два");
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page.getByText(/Цената трябва да е число/)).toBeVisible();
  await page.getByLabel("Цена в евро").fill("2,90");
  await page.getByLabel("Алергени").fill("яйца");
  await page.locator("input[type=file]").setInputFiles({ name: "IMG_1.jpg", mimeType: "image/jpeg", buffer: await phonePhoto() });
  await page.getByRole("button", { name: "Добави вариант" }).click();
  await page.getByLabel("Име на вариант").fill("с лютеница");
  await page.getByLabel("Цена на с лютеница").fill("3.1");
  await page.screenshot({ path: "test-results/shots/product.png", fullPage: true });
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page).toHaveURL(/\/admin\/products$/);

  await page.goto("/menu");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Кюфте", exact: true }) });
  await expect(row).toContainText("3,10");
  await expect(row).toContainText("яйца");
  const photo = row.locator("img");
  await photo.scrollIntoViewIfNeeded();
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  // The stored file: turned upright, shrunk, and without the original metadata.
  const src = new URL((await photo.getAttribute("src"))!, page.url()).searchParams.get("url")!;
  const meta = await sharp(await (await page.request.get(src)).body()).metadata();
  expect(meta).toMatchObject({ format: "webp", width: 1200, height: 1600 });
  expect(meta.exif).toBeUndefined();

  await page.goto("/admin/orders?search=маса кюфте");
  await expect(page.getByRole("main")).toContainText("2,40");

  // Removing the photo also deletes the file.
  await page.goto("/admin/products");
  await page.getByRole("link", { name: "Кюфте" }).click();
  await page.getByRole("button", { name: "Махни снимката" }).click();
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page).toHaveURL(/\/admin\/products$/);
  expect((await page.request.get(src)).status()).toBe(404);
});

test("a file that is not an image is refused and nothing is lost", async ({ page }) => {
  await signIn(page, "/admin/products/new");
  await page.getByLabel("Име", { exact: true }).fill("Тестова чорба");
  await page.getByLabel("Цена в евро").fill("4");
  await page.locator("input[type=file]").setInputFiles({ name: "x.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<svg/>") });
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page.getByText(/не е снимка/)).toBeVisible();
  await expect(page.getByLabel("Име", { exact: true })).toHaveValue("Тестова чорба");
  await page.getByRole("button", { name: "Махни снимката" }).click();
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page.getByRole("link", { name: "Тестова чорба" })).toBeVisible();
  await page.getByLabel("Наличен: Тестова чорба").uncheck();
  await expect(page.getByLabel("Наличен: Тестова чорба")).toBeEnabled();
  await page.goto("/menu");
  await expect(page.getByRole("listitem").filter({ hasText: "Тестова чорба" })).toContainText("Изчерпано");
  await page.goto("/admin/products");
  await shot(page, "products");
});

test("a cancelled order is announced to the kitchen", async ({ page, context }) => {
  await signIn(page, "/admin/orders/new");
  await page.getByLabel("Търси продукт").fill("капрезе");
  await page.getByRole("button", { name: /капрезе/ }).click();
  await page.getByLabel("Друго място").check();
  await page.getByLabel("Място", { exact: true }).fill("маса отказ");
  await page.getByRole("button", { name: /Изпрати/ }).click();
  await expect(page.getByText(/е изпратена/)).toBeVisible();
  await shot(page, "new-order");

  const kitchen = await context.newPage();
  await kitchen.goto("/kitchen");
  const card = kitchen.getByRole("listitem").filter({ hasText: "маса отказ" });
  await expect(card.getByRole("button", { name: "Изпълнена" })).toBeVisible();

  await page.goto("/admin/orders?search=маса отказ");
  await page.getByRole("button", { name: "Откажи" }).click();
  await page.getByRole("button", { name: "Откажи поръчката" }).click();
  await expect(page.getByRole("main").getByRole("listitem").first()).toContainText("Отказана");
  await expect(card).toContainText("ОТКАЗАНА", { timeout: 12_000 });
  await shot(kitchen, "cancelled");
  await card.getByRole("button", { name: "Видях, махни я" }).click();
  await expect(card).toHaveCount(0);
  await page.goto("/admin/orders");
  await expect(page.getByText("Няма поръчки, по-стари от 1 месец.")).toBeVisible();
  await shot(page, "orders");
});

test("categories can be added, renamed and removed", async ({ page }) => {
  await signIn(page, "/admin/categories");
  await page.getByLabel("Нова категория").fill("Закуски");
  await page.getByRole("button", { name: "Добави" }).click();
  await page.getByLabel("Име на Закуски").fill("Брънч");
  await page.getByLabel("Име на Закуски").press("Enter");
  await expect(page.getByLabel("Име на Брънч")).toBeVisible();
  await page.getByRole("button", { name: "Брънч нагоре" }).click();
  await expect(page.locator("main li").nth(-2).locator("input").first()).toHaveValue("Брънч");
  await shot(page, "categories");
  await page.locator("main li").nth(-2).getByRole("button", { name: "Изтрий" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Изтрий" }).click();
  await expect(page.getByLabel("Име на Брънч")).toHaveCount(0);
});

test("admin pages, orders and actions are closed without a session", async ({ page, browser }) => {
  for (const path of ["orders", "orders/new", "products", "products/new", `products/${randomUUID()}`, "categories", "tables", "tables/print", "settings"]) {
    const response = await page.request.get(`/admin/${path}`, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location).toContain("/login");
  }
  const headers = { origin: "http://localhost:3100" };
  expect((await page.request.post("/api/staff/orders", { data: {}, headers })).status()).toBe(401);

  // Record a real server action, then replay it from a browser that never signed in.
  await signIn(page, "/admin/categories");
  const sent = page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
  await page.getByLabel("Нова категория").fill("Първа");
  await page.getByRole("button", { name: "Добави" }).click();
  const action = await sent;
  const stranger = await browser.newContext();
  const replay = await stranger.request.post("http://localhost:3100/admin/categories", {
    headers: { ...headers, "next-action": action.headers()["next-action"], "content-type": action.headers()["content-type"] },
    data: action.postData()!.replace("Първа", "Чужда"),
    maxRedirects: 0,
  });
  expect(replay.headers()["x-action-redirect"] ?? replay.headers().location).toContain("/login");
  await page.reload();
  await expect(page.getByLabel("Име на Първа")).toBeVisible();
  await expect(page.getByLabel("Име на Чужда")).toHaveCount(0);
  await stranger.close();
});
