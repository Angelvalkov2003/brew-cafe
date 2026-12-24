import { expect, test, type Page } from "@playwright/test";

const logo = (page: Page) => page.getByRole("heading", { level: 1 }).getByRole("link");
const playing = (page: Page) =>
  page.locator("video").evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0);

for (const [name, width, height] of [["small", 320, 568], ["phone", 390, 844], ["tablet", 820, 1180], ["wide", 1440, 900], ["landscape", 844, 390]] as const) {
  test(`${name}: the logo moves from the video into the bar`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect.poll(() => playing(page)).toBe(true);
    const big = (await logo(page).boundingBox())!;
    const button = (await page.getByRole("link", { name: "Виж менюто и поръчай" }).boundingBox())!;
    const inner = await page.evaluate(() => document.documentElement.clientWidth);
    expect(button.y + button.height).toBeLessThanOrEqual(height);
    expect(Math.abs(big.x + big.width / 2 - inner / 2)).toBeLessThan(2);
    expect(big.width).toBeGreaterThan(130);
    expect(big.y).toBeGreaterThanOrEqual(0);
    expect(big.y + big.height).toBeLessThanOrEqual(button.y);
    await page.screenshot({ path: `test-results/shots/home-${name}.png` });

    // Half way it must be between the two sizes, not jump.
    await page.evaluate(() => window.scrollTo({ top: innerHeight * 0.27, behavior: "instant" }));
    await expect.poll(async () => (await logo(page).boundingBox())!.width).toBeLessThan(big.width * 0.85);
    expect((await logo(page).boundingBox())!.width).toBeGreaterThan(80);
    if (name === "phone") await page.screenshot({ path: "test-results/shots/home-half.png" });

    await page.evaluate(() => window.scrollTo({ top: innerHeight * 1.2, behavior: "instant" }));
    await expect.poll(async () => Math.round((await logo(page).boundingBox())!.width)).toBe(74);
    const small = (await logo(page).boundingBox())!;
    expect(small.y).toBeCloseTo(4, 0);
    expect(small.x).toBeCloseTo(Math.max(0, (inner - 768) / 2) + 16, 0);
    // It rests once it is out of sight; short pages may keep part of it on tall screens.
    const visible = await page.locator("video").evaluate((v) => v.getBoundingClientRect().bottom > 0);
    await expect.poll(() => playing(page)).toBe(visible);
    if (width < 500) expect(visible).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: `test-results/shots/home-${name}-down.png` });

    await logo(page).click();
    await expect.poll(async () => (await logo(page).boundingBox())!.width).toBeCloseTo(big.width, 0);
    await expect.poll(() => playing(page)).toBe(true);
  });
}

test("the video can be stopped and stays stopped", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Спри видеото" }).click();
  await expect.poll(() => playing(page)).toBe(false);
  await page.evaluate(() => window.scrollTo({ top: 2000, behavior: "instant" }));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(500);
  expect(await playing(page)).toBe(false);
  await page.getByRole("button", { name: "Пусни видеото" }).click();
  await expect.poll(() => playing(page)).toBe(true);
});

test("less motion: a still picture, no video download, no gradual logo", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const videos: string[] = [];
  page.on("request", (r) => /hero\.(webm|mp4)/.test(r.url()) && videos.push(r.url()));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("video")).toHaveCount(0);
  expect(videos).toEqual([]);
  const width = (await logo(page).boundingBox())!.width;
  await page.evaluate(() => window.scrollTo({ top: innerHeight * 0.2, behavior: "instant" }));
  await page.waitForTimeout(200);
  expect((await logo(page).boundingBox())!.width).toBeCloseTo(width, 0);
});

test("a refused autoplay leaves the picture", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: /видеото/ })).toHaveCount(0);
  await expect(page.locator("video")).toHaveCSS("opacity", "0");
});

test("contacts, category links and what a shared link shows", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Контакти" }).click();
  await expect(page.getByRole("link", { name: "089 888 3828" })).toBeInViewport();
  await expect(page.getByRole("link", { name: "089 888 3828" })).toHaveAttribute("href", "tel:+359898883828");
  const image = await page.locator('meta[property="og:image"]').getAttribute("content");
  // next dev always points this one at localhost; production uses SITE_URL.
  expect(image).toContain("/opengraph-image");
  const file = await page.request.get(new URL(image!).pathname);
  expect(file.headers()["content-type"]).toContain("image/jpeg");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https:\/\/brew\.example\/?$/);
  await page.getByRole("link", { name: "Уиски" }).click();
  await expect(page).toHaveURL(/\/menu#/);
  await expect(page.getByRole("heading", { name: "Уиски" })).toBeInViewport();
});
