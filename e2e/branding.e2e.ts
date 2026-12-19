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

test("the landing page uses the cream theme with the brand plum accent", async ({ page }) => {
  await page.goto("/");
  // Cream paper background and dark ink headline, like the rest of the app.
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(244, 241, 234)");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("color", "rgb(28, 26, 22)");
  // The main call to action is the brand plum (#852970) with white text.
  const apply = page.locator(".lp-hero").getByRole("link", { name: "Apply to next cohort" });
  await expect(apply).toHaveCSS("background-color", "rgb(133, 41, 112)");
  await expect(apply).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(page.getByRole("button", { name: "Sign in with Slack" }).first()).toBeVisible();
});

test("the mark appears in the founder and admin headers", async ({ founder, admin }) => {
  await founder.page.goto("/founder");
  await expect(founder.page.getByTestId("brand-mark")).toBeVisible();
  await admin.page.goto("/admin");
  await expect(admin.page.getByTestId("brand-mark")).toBeVisible();
});

test("the signed-in app uses the brand plum accent, not the old green", async ({ founder }) => {
  await founder.page.goto("/founder");
  const accent = await founder.page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--teal").trim()
  );
  expect(accent).toBe("#852970");
  await expect(founder.page.locator("body")).toHaveCSS("background-color", "rgb(244, 241, 234)");
});

for (const [name, size] of [
  ["desktop", { width: 1280, height: 900 }],
  ["phone", { width: 390, height: 800 }],
] as const) {
  test(`the landing page never scrolls sideways on a ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await page.waitForLoadState("load");
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(scroll).toBeLessThanOrEqual(client);
  });
}

test("Apply is the main call to action and sign-in is a quiet link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  const hero = page.locator(".lp-hero");
  const apply = hero.getByRole("link", { name: "Apply to next cohort" });
  await expect(apply).toHaveClass(/btn-primary/);
  // Visible without scrolling on a phone, and tall enough to tap.
  const box = (await apply.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(800);
  expect(box.height).toBeGreaterThanOrEqual(44);
  // Members still have a way in, as a text link rather than a second button.
  const signIn = hero.getByRole("button", { name: "Sign in with Slack" });
  await expect(signIn).toBeVisible();
  await expect(signIn).not.toHaveClass(/btn/);
});

test("advisor faces sit in the hero and the roster still names everyone", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".lp-faces img")).toHaveCount(9);
  await expect(page.locator(".lp-faces")).toBeInViewport();
  await expect(page.locator(".lp-advisors li")).toHaveCount(9);
});

test("landing links are easy to hit and show a focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  const links = page.locator(".lp-linkedin");
  await expect(links.first()).toBeAttached();
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const el = document.activeElement!;
    const s = getComputedStyle(el);
    return { width: s.outlineWidth, style: s.outlineStyle };
  });
  expect(outline.style).toBe("solid");
  expect(outline.width).toBe("2px");
});

// On a phone the header must stay tidy: the wordmark on one line with the mic
// centred beside it, nothing pushing the page sideways, buttons on one line,
// and the brand lined up with the page content below it.
for (const width of [390, 320]) {
  test(`app headers sit evenly on a ${width}px phone`, async ({ founder, advisor, admin }) => {
    const cases = [
      { page: founder.page, url: "/founder", mark: ".topbar .mark", signOut: ".topbar button" },
      { page: advisor.page, url: "/advisor", mark: ".topbar .mark", signOut: ".topbar button" },
      { page: admin.page, url: "/admin", mark: ".adm-mark", signOut: ".adm-signout" },
    ];
    for (const { page, url, mark, signOut } of cases) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(url);
      await page.waitForLoadState("load");

      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll, `${url} scrolls sideways`).toBeLessThanOrEqual(client);

      const wordmark = page.locator(mark);
      const markBox = (await wordmark.boundingBox())!;
      const micBox = (await wordmark.getByTestId("brand-mark").boundingBox())!;
      const textBox = (await wordmark.locator("em").boundingBox())!;
      // One line: no taller than the 34px mic plus a little.
      expect(markBox.height, `${url} wordmark wraps`).toBeLessThanOrEqual(44);
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(width);
      // Mic centred on the text, within a couple of pixels.
      const centre = (b: { y: number; height: number }) => b.y + b.height / 2;
      expect(Math.abs(centre(micBox) - centre(textBox))).toBeLessThanOrEqual(3);

      // Sign out stays one line and on screen.
      const out = (await page.locator(signOut).boundingBox())!;
      expect(out.height).toBeLessThanOrEqual(44);
      expect(out.x + out.width).toBeLessThanOrEqual(width);

      // The brand lines up with the page heading.
      const h1 = (await page.getByRole("heading", { level: 1 }).first().boundingBox())!;
      expect(Math.abs(markBox.x - h1.x), `${url} brand and heading misaligned`).toBeLessThanOrEqual(2);
    }
  });
}
