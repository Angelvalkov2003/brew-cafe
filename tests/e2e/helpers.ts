import { expect, type Page } from "@playwright/test";

export const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/shots/${name}.png` });

export async function signIn(page: Page, path: string) {
  await page.goto(path);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Парола").fill("e2e-only-password");
  await page.getByRole("button", { name: "Влез" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}
