import { expect, test } from "./fixtures";

test("the landing page shows the Pitch Labs mark and the browser tab icon", async ({ page }) => {
  await page.goto("/");
  const mark = page.getByTestId("brand-mark");
  await expect(mark).toBeVisible();
  // The image really loads, rather than showing a broken link.
  await expect
    .poll(() => mark.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);

  const icon = await page.locator('link[rel="icon"]').first().getAttribute("href");
  expect(icon).toMatch(/\/icon\.png/);
  expect((await page.request.get(icon!)).status()).toBe(200);
});

test("the landing page uses the Pitch Labs brand theme", async ({ page }) => {
  await page.goto("/");
  // Deep purple background (#18072B) and soft off-white headline text.
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(24, 7, 43)");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("color", "rgb(236, 232, 243)");
  // The primary call to action stays readable and visible.
  await expect(page.getByRole("button", { name: "Sign in with Slack" }).first()).toBeVisible();
});

test("the mark appears in the founder and admin headers", async ({ founder, admin }) => {
  await founder.page.goto("/founder");
  await expect(founder.page.getByTestId("brand-mark")).toBeVisible();
  await admin.page.goto("/admin");
  await expect(admin.page.getByTestId("brand-mark")).toBeVisible();
});
