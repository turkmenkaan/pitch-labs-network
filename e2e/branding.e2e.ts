import { expect, test } from "./fixtures";

test("the landing page shows the Pitch Labs mark and the browser tab icon", async ({ page }) => {
  await page.goto("/");
  const mark = page.getByTestId("brand-mark");
  await expect(mark).toBeVisible();
  // The image really loads, rather than showing a broken link.
  await expect
    .poll(() => mark.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);

  // A tab icon for light and for dark browser themes, both real files.
  const icons = await page.locator('link[rel="icon"]').evaluateAll((els) =>
    els.map((el) => ({ href: el.getAttribute("href")!, media: el.getAttribute("media") }))
  );
  expect(icons.map((i) => i.media).sort()).toEqual([
    "(prefers-color-scheme: dark)",
    "(prefers-color-scheme: light)",
  ]);
  for (const { href } of icons) {
    expect(href).toContain("/brand/mark-for-");
    expect((await page.request.get(href)).status()).toBe(200);
  }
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
