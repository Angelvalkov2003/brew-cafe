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

    // One small scroll is enough; the logo then glides all the way by itself.
    const path = page.evaluate(
      () =>
        new Promise<{ widths: number[]; tops: number[] }>((done) => {
          const el = document.querySelector("h1 a img")!;
          const widths: number[] = [];
          const tops: number[] = [];
          window.scrollTo({ top: innerHeight * 0.12, behavior: "instant" });
          const begin = performance.now();
          const step = () => {
            const box = el.getBoundingClientRect();
            widths.push(box.width);
            tops.push(box.top + box.height / 2);
            const landed = performance.now() - begin > 1500 && widths.at(-1) === widths.at(-4);
            if (!landed && performance.now() - begin < 8000) requestAnimationFrame(step);
            else done({ widths, tops });
          };
          requestAnimationFrame(step);
        }),
    );
    if (name === "phone") {
      await page.waitForTimeout(330);
      await page.screenshot({ path: "test-results/shots/home-half.png" });
    }
    const { widths, tops } = await path;
    expect(Math.round(widths.at(-1)!)).toBe(74);
    expect(tops.filter((top) => top > 40 && top < tops[0] - 4).length).toBeGreaterThan(5);
    for (let i = 1; i < tops.length; i++) {
      expect(tops[i]).toBeLessThanOrEqual(tops[i - 1] + 0.5);
      // Always upright and only smaller: a turning logo would have a wider box on the way.
      expect(widths[i]).toBeLessThanOrEqual(widths[i - 1] + 0.5);
    }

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
  await page.evaluate(() => window.scrollTo({ top: innerHeight * 0.2, behavior: "instant" }));
  await expect(page.getByRole("banner")).toHaveAttribute("data-docked", "true");
  expect(Math.round((await logo(page).boundingBox())!.width)).toBe(74);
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

test("a phone too busy to draw makes the logo wait, never jump", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("loader")).toHaveCount(0);
  const tops = await page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const el = document.querySelector("h1 a img")!;
        const seen: number[] = [];
        window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" });
        let frames = 0;
        const step = () => {
          const box = el.getBoundingClientRect();
          seen.push(box.top + box.height / 2);
          // Three long freezes on the way.
          if ([4, 10, 16].includes(++frames)) for (const end = performance.now() + 300; performance.now() < end; );
          if ((frames > 60 && seen.at(-1) === seen.at(-4)) || frames > 600) done(seen);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
  expect(tops.at(-1)).toBeCloseTo(36, 0);
  for (let i = 1; i < tops.length; i++) expect(tops[i - 1] - tops[i]).toBeLessThan(40);
});

test("Instagram and the map lead to the venue", async ({ page }) => {
  for (const path of ["/", "/menu"]) {
    await page.goto(path);
    await expect(page.getByRole("banner").getByRole("link", { name: "BREW в Instagram" })).toHaveAttribute("href", "https://www.instagram.com/brew.cafe26/");
  }
  await page.goto("/");
  const map = page.getByTitle(/Карта/);
  await map.scrollIntoViewIfNeeded();
  await expect(map).toHaveAttribute("src", /google\.com\/maps/);
  await page.waitForTimeout(5_000);
  await page.screenshot({ path: "test-results/shots/home-map.png" });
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
