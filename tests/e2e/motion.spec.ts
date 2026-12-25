import { expect, test } from "@playwright/test";

test("the logo fills the screen on arrival and between pages, then gets out of the way", async ({ page }) => {
  await page.goto("/menu", { waitUntil: "commit" });
  const loader = page.getByTestId("loader");
  await expect(loader).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/shots/loader.png" });
  await expect(loader).toBeHidden();

  // Links within the page do not bring it back.
  await page.getByRole("navigation", { name: "Категории" }).getByRole("link").nth(1).click();
  await expect(loader).toBeHidden();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

  await page.getByRole("link", { name: "BREW, начална страница" }).click();
  await expect(loader).toBeVisible();
  await expect(page).toHaveURL("/");
  await expect(loader).toBeHidden();
  await page.getByRole("link", { name: "Виж менюто и поръчай" }).click();
  await expect(loader).toBeVisible();
  await expect(page).toHaveURL(/\/menu$/);
  await expect(loader).toBeHidden();

  await page.goto("/login");
  await expect(loader).toHaveCount(0);
});

test("without scripts the page still appears", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/menu");
  await expect(page.getByTestId("loader")).toBeHidden();
  await context.close();
});

test("an added product flies into the cart, and less motion skips it", async ({ page }) => {
  await page.goto("/menu");
  await expect(page.getByTestId("loader")).toBeHidden();
  await page.getByRole("button", { name: "Добави Чай" }).click();
  const ball = page.locator(".cart-flight");
  await expect(ball).toHaveCount(1);
  await page.waitForTimeout(250);
  await page.screenshot({ path: "test-results/shots/flight.png" });
  await expect(ball).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Количка \(1\)/ })).toBeVisible();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Увеличи Чай" }).click();
  await expect(page.getByRole("link", { name: /Количка \(2\)/ })).toBeVisible();
  await expect(ball).toHaveCount(0);
});
