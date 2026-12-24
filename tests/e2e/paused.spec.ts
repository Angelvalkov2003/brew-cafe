import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("pausing stops customers but not staff", async ({ page }) => {
  await page.goto("/menu");
  await page.getByRole("button", { name: "Добави Матча" }).click();
  await page.goto("/cart");
  await page.getByLabel("Къде седиш?").fill("маса 9");

  const staff = await page.context().newPage();
  await signIn(staff, "/admin/settings");
  await staff.getByRole("button", { name: "Спри поръчките" }).click();
  await expect(staff.getByText("Поръчките от сайта са спрени")).toBeVisible();

  await page.getByRole("button", { name: "Поръчай" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("не приемаме поръчки");
  await page.goto("/menu");
  await expect(page.getByText(/В момента не приемаме/)).toBeVisible();

  await staff.goto("/admin/orders/new");
  await staff.getByRole("button", { name: /Матча/ }).click();
  await staff.getByLabel("Друго място").check();
  await staff.getByLabel("Място", { exact: true }).fill("маса 9");
  await staff.getByRole("button", { name: /Изпрати/ }).click();
  await expect(staff.getByText(/е изпратена/)).toBeVisible();
  await staff.goto("/admin/settings");
  await staff.getByRole("button", { name: "Пусни поръчките" }).click();
  await expect(staff.getByText("Приемаме поръчки от сайта")).toBeVisible();
});
