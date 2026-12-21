// An admin sets an advisor up on NeetoCal from Members: invite, wait for them
// to connect their calendar, then create and link their booking page. The dev
// server's NeetoCal calls go to a stand-in API this file runs.
import { bookingPageSlug } from "../lib/neetocal";
import { db, expect, test } from "./fixtures";
import { memberRow } from "./helpers/members";
import { workspace } from "./helpers/neetocal";
import { startFakeNeeto, type FakeNeeto } from "./helpers/neetocal-api";

// The stand-in listens on one port, so these run one at a time, and only
// against a local dev server that can reach it.
test.describe.configure({ mode: "serial" });
test.skip(
  new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000").hostname !== "localhost",
  "needs a local dev server pointed at the stand-in NeetoCal API"
);

let neeto: FakeNeeto;
test.beforeAll(async () => {
  neeto = await startFakeNeeto();
});
test.afterAll(async () => {
  await neeto.close();
});

const setupForm = async (page: import("@playwright/test").Page, email: string) => {
  const row = await memberRow(page, "advisor", email);
  await row.locator("details.adm-edit summary").click();
  return row.getByTestId("neetocal-setup");
};
const slugOf = async (id: string) =>
  (await db().advisor.findUniqueOrThrow({ where: { id } })).neetoCalSlug;
const callsFor = (email: string, method: string, path: string) =>
  neeto.calls.filter(
    (c) =>
      c.method === method &&
      c.path.startsWith(path) &&
      (JSON.stringify(c.body ?? "").includes(email) || c.path.includes(encodeURIComponent(email)))
  );

test("an admin invites an advisor, then creates their booking page once their calendar is connected", async ({
  admin,
  advisor,
}) => {
  await db().advisor.update({ where: { id: advisor.row.id }, data: { neetoCalSlug: null } });
  const slug = bookingPageSlug(advisor.row.name);

  // First click: they're not in the workspace yet, so they're invited.
  const form = await setupForm(admin.page, advisor.email);
  await form.getByRole("button", { name: "Set up NeetoCal" }).click();
  await expect(form.getByRole("status")).toContainText(`Invited ${advisor.row.name} to NeetoCal`);
  expect(callsFor(advisor.email, "POST", "/team-members").map((c) => c.body)).toEqual([
    { emails: [advisor.email], send_invitation_email: "true" },
  ]);
  expect(await slugOf(advisor.row.id)).toBeNull();

  // Before they've connected Google, NeetoCal won't make the page. No second invite.
  await form.getByRole("button", { name: "Set up NeetoCal" }).click();
  await expect(form.getByRole("status")).toContainText("hasn't connected their Google Calendar");
  expect(callsFor(advisor.email, "POST", "/team-members")).toHaveLength(1);
  expect(await slugOf(advisor.row.id)).toBeNull();

  // Once they have, the page is made from the template and linked. Joining
  // gave them NeetoCal's default page (Jitsi, 30 minutes); that one is ignored.
  neeto.connect(advisor.email);
  const neetoDefault = `meeting-with-${slug.replace(/^pitch-labs-/, "")}`;
  neeto.addPage(neetoDefault, advisor.email);
  await form.getByRole("button", { name: "Set up NeetoCal" }).click();
  const link = `https://${workspace()}.neetocal.com/${slug}`;
  await expect(form.getByRole("status")).toContainText(`Created and linked ${advisor.row.name}'s booking page: ${link}`);
  expect(await slugOf(advisor.row.id)).toBe(slug);
  expect(slug).toMatch(/^pitch-labs-/);
  expect(callsFor(advisor.email, "POST", "/meetings").at(-1)?.body).toEqual({
    template_id: process.env.NEETOCAL_TEMPLATE_ID,
    name: `Meeting with ${advisor.row.name}`,
    slug,
    hosts: [advisor.email],
    duration: 60,
  });

  // The button is gone, and the page shows in their profile.
  await expect(form.getByRole("button", { name: "Set up NeetoCal" })).toHaveCount(0);
  const row = await memberRow(admin.page, "advisor", advisor.email);
  await row.locator("details.adm-edit summary").click();
  await expect(row.getByLabel("NeetoCal booking page")).toHaveValue(link);
  await expect(row.getByTestId("neetocal-setup")).toHaveCount(0);

  await admin.page.goto("/admin/audit");
  await expect(admin.page.getByText(`Invited advisor ${advisor.row.name} to NeetoCal`).first()).toBeVisible();
  await expect(
    admin.page.getByText(`NeetoCal page none → ${slug} (created from the template)`).first()
  ).toBeVisible();

  await db().advisor.update({ where: { id: advisor.row.id }, data: { neetoCalSlug: null } });
});

test("NeetoCal errors are shown and nothing is saved", async ({ admin, otherAdvisor }) => {
  await db().advisor.update({ where: { id: otherAdvisor.row.id }, data: { neetoCalSlug: null } });
  neeto.failFor(otherAdvisor.email);
  const form = await setupForm(admin.page, otherAdvisor.email);
  await form.getByRole("button", { name: "Set up NeetoCal" }).click();
  await expect(form.getByRole("status")).toContainText(
    "NeetoCal couldn't look up the advisor: Something went wrong"
  );
  expect(callsFor(otherAdvisor.email, "POST", "/team-members")).toHaveLength(0);
  expect(await slugOf(otherAdvisor.row.id)).toBeNull();
});

test("an advisor who already has a page can't be set up again: the server refuses", async ({
  admin,
  advisor,
}) => {
  await db().advisor.update({ where: { id: advisor.row.id }, data: { neetoCalSlug: null } });
  const form = await setupForm(admin.page, advisor.email);

  // Someone links a page while this admin has the panel open.
  await db().advisor.update({ where: { id: advisor.row.id }, data: { neetoCalSlug: "already-there" } });
  // Count only this advisor's calls: other workers' tests share the stand-in.
  const mine = () =>
    neeto.calls.filter(
      (c) =>
        JSON.stringify(c.body ?? "").includes(advisor.email) ||
        c.path.includes(encodeURIComponent(advisor.email))
    ).length;
  const before = mine();
  await form.getByRole("button", { name: "Set up NeetoCal" }).click();
  await expect(form.getByRole("status")).toContainText("already has a NeetoCal booking page");
  expect(mine()).toBe(before);
  expect(await slugOf(advisor.row.id)).toBe("already-there");

  // And with a page linked, the button isn't offered.
  const row = await memberRow(admin.page, "advisor", advisor.email);
  await row.locator("details.adm-edit summary").click();
  await expect(row.getByTestId("neetocal-setup")).toHaveCount(0);

  await db().advisor.update({ where: { id: advisor.row.id }, data: { neetoCalSlug: null } });
});
