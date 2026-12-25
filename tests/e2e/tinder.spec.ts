import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { signIn } from "./helpers";

test.describe.configure({ mode: "serial" });
test.use({ hasTouch: true, isMobile: true });

// Menu order. The sandwich has options.
const PRODUCTS = [
  ["Горещ шоколад", "#7a4a2a"],
  ["Аперол Шприц", "#d0562a"],
  ["Салата капрезе", "#4c7a3a"],
  ["Клуб сандвич", "#b58a3a"],
  ["Торта парче", "#5a3020"],
];
const photos: string[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  await page.goto("/combos");
  await expect(page.getByText("В момента няма избрани предложения.")).toBeVisible();
  await signIn(page, "/admin/products");
  for (const [name, background] of PRODUCTS) {
    await page.goto("/admin/products");
    await page.getByRole("link", { name, exact: true }).click();
    const buffer = await sharp({ create: { width: 900, height: 1600, channels: 3, background } }).jpeg().toBuffer();
    await page.locator("input[type=file]").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer });
    await page.getByLabel("Промотиран (показва се в Комбота)").check();
    await page.getByRole("button", { name: "Запази" }).click();
    await expect(page).toHaveURL(/\/admin\/products$/);
  }
  // Promoted without a photo: must stay out of the deck.
  await page.getByLabel("Промотиран: Капучино").check();
  await expect(page.getByText(/Промотиран, но без снимка/).first()).toBeVisible();
  await page.goto("/combos");
  await expect(page.getByText("1 от 5")).toBeVisible();
  await page.goto("/menu");
  for (const src of await page.locator("main li img").evaluateAll((all) => all.map((i) => (i as HTMLImageElement).src))) {
    const file = decodeURIComponent(src).match(/local-images\/([\w-]+\.webp)/)?.[1];
    if (file) photos.push(file);
  }
  await page.close();
});

test.afterAll(() => Promise.all(photos.map((f) => rm(`public/local-images/${f}`, { force: true }))));

/** Real touch events, so the browser itself decides between swiping and scrolling. */
async function swipe(page: Page, from: [number, number], to: [number, number], { steps = 8, hold = 0, pause = 16 } = {}) {
  // Raw touches do not wait by themselves for the loading screen to leave.
  await expect(page.getByTestId("loader")).toHaveCount(0);
  const cdp = await page.context().newCDPSession(page);
  const at = (t: number) => [{ x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / steps) });
    await page.waitForTimeout(pause);
  }
  await page.waitForTimeout(hold);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const title = (page: Page) => page.getByTestId("card").getByRole("heading");
const cart = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("brew-cart-v1") ?? "[]") as { name: string; option_name: string | null; quantity: number }[])
    .map((l) => [l.name, l.option_name, l.quantity]));

test("swiping, choosing an option, undo and the summary", async ({ page }) => {
  await page.goto("/menu");
  await page.getByRole("link", { name: /Плъзгай/ }).click();
  await expect(title(page)).toHaveText("Горещ шоколад");
  await page.waitForLoadState("networkidle");

  await swipe(page, [150, 400], [330, 410]);
  await expect(title(page)).toHaveText("Аперол Шприц");
  expect(await cart(page)).toEqual([["Горещ шоколад", null, 1]]);

  await swipe(page, [250, 400], [70, 410]);
  await expect(title(page)).toHaveText("Салата капрезе");
  expect(await cart(page)).toHaveLength(1);

  await page.getByRole("button", { name: "Искам" }).click();
  await expect(title(page)).toHaveText("Клуб сандвич");
  expect(await cart(page)).toHaveLength(2);

  // Undo takes the last one back out, then forward again.
  await page.getByRole("button", { name: "Върни" }).click();
  await expect(title(page)).toHaveText("Салата капрезе");
  expect(await cart(page)).toEqual([["Горещ шоколад", null, 1]]);
  await page.getByRole("button", { name: "Искам" }).click();
  await expect(title(page)).toHaveText("Клуб сандвич");

  // Closing the options without choosing adds nothing and keeps the card.
  await swipe(page, [150, 400], [330, 410]);
  await page.getByRole("dialog").getByRole("button", { name: "Затвори" }).click();
  await expect(title(page)).toHaveText("Клуб сандвич");
  expect(await cart(page)).toHaveLength(2);
  await page.getByRole("button", { name: "Искам" }).click();
  await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
  await expect(title(page)).toHaveText("Торта парче");
  expect((await cart(page))[2][1]).toBeTruthy();

  await page.getByRole("button", { name: "Следващ" }).click();
  await expect(page.getByRole("heading", { name: "Твоят избор" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(3);
  await page.screenshot({ path: "test-results/shots/tinder-end.png" });
  await page.getByRole("link", { name: "Към количката (3)" }).click();
  await expect(page.getByRole("main")).toContainText("Клуб сандвич");
});

test("small, vertical, edge and hesitant touches decide nothing", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("img", { name: "Аперол Шприц" })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/home-deck.png", fullPage: true });
  await page.getByRole("link", { name: "Плъзгай комбота" }).click();
  await expect(title(page)).toHaveText("Горещ шоколад");
  await page.waitForLoadState("networkidle");
  const still = async () => {
    await page.waitForTimeout(500);
    await expect(title(page)).toHaveText("Горещ шоколад");
    expect(await page.getByTestId("card").evaluate((e) => e.style.transform)).toBe("");
    await expect(page).toHaveURL(/\/combos$/);
  };
  await swipe(page, [200, 400], [215, 400]);
  await still();
  await swipe(page, [200, 300], [230, 560]);
  await still();
  await swipe(page, [6, 400], [300, 400]);
  await still();
  await swipe(page, [385, 400], [90, 400]);
  await still();
  await swipe(page, [150, 400], [210, 400], { hold: 300 });
  await still();
  expect(await cart(page)).toEqual([]);
  // A short but quick flick counts.
  await swipe(page, [250, 400], [180, 400], { steps: 3, pause: 5 });
  await expect(title(page)).toHaveText("Аперол Шприц");
});

test("fast double taps, keys, reduced motion and a full cart", async ({ page }) => {
  await page.goto("/combos");
  await expect(title(page)).toHaveText("Горещ шоколад");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Искам" }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(title(page)).toHaveText("Аперол Шприц");
  await page.waitForTimeout(500);
  await expect(title(page)).toHaveText("Аперол Шприц");
  expect(await cart(page)).toEqual([["Горещ шоколад", null, 1]]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("Салата капрезе");
  await page.keyboard.press("Backspace");
  await expect(title(page)).toHaveText("Аперол Шприц");
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("Салата капрезе");
  expect(await cart(page)).toHaveLength(2);

  await page.evaluate(() => {
    const lines = JSON.parse(localStorage.getItem("brew-cart-v1")!);
    lines[0].quantity = 1000;
    localStorage.setItem("brew-cart-v1", JSON.stringify(lines));
  });
  await page.getByRole("button", { name: "Искам" }).click();
  await expect(page.getByText(/Количката е пълна/)).toBeVisible();
  await expect(title(page)).toHaveText("Салата капрезе");
});

test("on arrival the card leans left and right by itself, until it is touched", async ({ page }) => {
  // The old address still works.
  await page.goto("/tinder");
  await expect(page).toHaveURL(/\/combos$/);
  const hint = page.getByText("Плъзни наляво или надясно");
  await expect(hint).toBeVisible();
  const leans = await page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const seen: number[] = [];
        const step = () => {
          const card = document.querySelector<HTMLElement>("[data-testid=card]")!;
          seen.push(new DOMMatrix(card.style.transform || "none").e);
          if (document.querySelector(".swipe-hint")) requestAnimationFrame(step);
          else done(seen);
        };
        step();
      }),
  );
  expect(Math.min(...leans)).toBeLessThan(-65);
  expect(Math.max(...leans)).toBeGreaterThan(65);
  expect(leans.indexOf(Math.min(...leans))).toBeLessThan(leans.indexOf(Math.max(...leans)));
  for (let i = 1; i < leans.length; i++) expect(Math.abs(leans[i] - leans[i - 1])).toBeLessThan(15);
  await expect(title(page)).toHaveText("Горещ шоколад");
  expect(await cart(page)).toEqual([]);

  await page.reload();
  await expect(page.getByTestId("loader")).toHaveCount(0);
  await page.waitForTimeout(1_300);
  await page.screenshot({ path: "test-results/shots/hint-left.png" });
  await swipe(page, [200, 400], [205, 400]);
  await expect(hint).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await page.getByTestId("card").evaluate((e) => e.style.transform)).toBe("");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(hint).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(await page.getByTestId("card").evaluate((e) => e.style.transform)).toBe("");
});

test("fits a small phone and a wide screen", async ({ page }) => {
  await page.goto("/combos");
  for (const [width, height] of [[320, 568], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("button", { name: "Искам" })).toBeInViewport({ ratio: 1 });
    await expect(title(page)).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/shots/tinder-${width}.png` });
  }
});

test("a combo is added in the admin, swiped into the cart, and split between the screens", async ({ page, browser }) => {
  const staff = await browser.newContext({ viewport: { width: 1180, height: 900 } });
  const admin = await staff.newPage();
  await signIn(admin, "/admin/products/new");
  await admin.waitForLoadState("networkidle");
  await admin.getByLabel("Име", { exact: true }).fill("Комбо Тест");
  await admin.getByLabel("И двете").check();
  await admin.getByLabel("Какво прави кухнята").fill("Пържола");
  await admin.getByLabel("Какво прави барът").fill("Лимонада");
  await admin.getByLabel("Цена в евро").fill("12,90");
  await admin.getByLabel("Това е комбо").check();
  const buffer = await sharp({ create: { width: 900, height: 1600, channels: 3, background: "#884422" } }).jpeg().toBuffer();
  await admin.locator("input[type=file]").setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer });
  await admin.getByRole("button", { name: "Запази" }).click();
  await expect(admin).toHaveURL(/\/admin\/products$/);

  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Комбота" }).click();
  await expect(title(page)).toHaveText("Комбо Тест");
  await page.waitForLoadState("networkidle");
  const src = await page.getByTestId("card").locator("img").getAttribute("src");
  photos.push(decodeURIComponent(src!).match(/local-images\/([\w-]+\.webp)/)![1]);
  await swipe(page, [150, 400], [330, 410]);
  await expect(title(page)).toHaveText("Горещ шоколад");
  await page.getByRole("link", { name: "Количка (1)" }).click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Ще я взема от бара").check();
  await page.getByLabel("Име за поръчката").fill("Комбо гост");
  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.getByRole("heading", { name: "Приехме поръчката" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("включено");
  await expect(page.getByRole("banner").getByRole("link", { name: "Комбота" })).toHaveClass(/glow/);
  await expect(page.getByText("Виж нашите промоции")).toHaveCount(0);
  for (const [path, part, other] of [["/kitchen", "Пържола", "Лимонада"], ["/bar", "Лимонада", "Пържола"]]) {
    await admin.goto(path);
    const card = admin.getByRole("listitem").filter({ hasText: "Комбо гост" });
    await expect(card).toContainText(part);
    await expect(card).not.toContainText(other);
  }
  await staff.close();
});
