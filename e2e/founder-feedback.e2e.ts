// Founders rate the advisor after a meeting, the way advisors rate founders.
// Only admins see those ratings.
import { db, expect, test } from "./fixtures";
import { anHourAgo, createRequest, uniqueTopic } from "./helpers/data";
import { card } from "./helpers/flows";
import { memberRow } from "./helpers/members";

const row = (id: string) => db().meetingRequest.findUniqueOrThrow({ where: { id } });

// An accepted meeting that was due an hour ago, with the answers given so far.
async function pastMeeting(
  advisorId: string,
  founderId: string,
  answers: { advisorMet?: boolean; founderMet?: boolean; adminMet?: boolean } = {}
) {
  const topic = uniqueTopic("Founder feedback");
  const request = await createRequest({
    advisorId,
    founderId,
    topic,
    status: "ACCEPTED",
    scheduledAt: anHourAgo(),
    ...answers,
  });
  return { topic, request };
}

test("the founder rates the advisor once they've met, and only admins see it", async ({
  founder,
  advisor,
  admin,
}) => {
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    advisorMet: true,
  });
  const note = `Clear advice on pricing ${topic}`;

  // No rating is asked for before the founder says the meeting happened.
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine.getByRole("button", { name: "Submit feedback" })).toHaveCount(0);

  await mine.getByRole("button", { name: "Yes, we met" }).click();
  await expect(mine.locator(".pill")).toHaveText("Completed");

  // The meeting moves up to "Needs your answer" until the founder rates it.
  const needsAnswer = founder.page.locator("section", {
    has: founder.page.getByRole("heading", { name: "Needs your answer" }),
  });
  await expect(needsAnswer.locator("article", { hasText: topic })).toBeVisible();

  await mine.getByRole("button", { name: "5 stars" }).click();
  await mine.getByPlaceholder(/was the advice useful/i).fill(note);
  await mine.getByRole("button", { name: "Submit feedback" }).click();

  await expect(mine).toContainText("Your feedback");
  await expect(mine).toContainText(note);
  await expect(mine.getByLabel("Rated 5 of 5")).toBeVisible();
  await expect(mine.getByRole("button", { name: "Submit feedback" })).toHaveCount(0);
  await expect(needsAnswer).toHaveCount(0);
  expect(await row(request.id)).toMatchObject({ founderRating: 5, founderFeedback: note });

  // The advisor doesn't see what the founder said.
  await advisor.page.goto("/advisor");
  await expect(card(advisor.page, topic)).toBeVisible();
  await expect(card(advisor.page, topic)).not.toContainText(note);

  // Admins see it on the request, and in the advisor's average.
  await admin.page.goto(`/admin/activity?advisor=${advisor.row.id}`);
  await expect(admin.page.locator("tr", { hasText: topic })).toContainText(
    `Founder rated 5/5: “${note}”`
  );
  const ledgerRow = admin.page.locator("tr", { hasText: advisor.row.name }).first();
  await expect(ledgerRow).toContainText("5.0");
  await expect(ledgerRow).toContainText("1 rating");
});

test("a rating and a note are both required", async ({ founder, advisor }) => {
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    founderMet: true,
  });
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);

  await mine.getByPlaceholder(/was the advice useful/i).fill("Helpful.");
  await mine.getByRole("button", { name: "Submit feedback" }).click();
  await expect(mine).toContainText("Give the advisor a rating from 1 to 5.");

  await mine.getByRole("button", { name: "3 stars" }).click();
  await mine.getByPlaceholder(/was the advice useful/i).fill("   ");
  await mine.getByRole("button", { name: "Submit feedback" }).click();
  await expect(mine).toContainText("Add a short note about how it went.");

  expect(await row(request.id)).toMatchObject({ founderRating: null, founderFeedback: null });
});

test("no rating when the founder says it didn't happen", async ({ founder, advisor }) => {
  const { topic } = await pastMeeting(advisor.row.id, founder.row.id, {
    advisorMet: false,
  });
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await mine.getByRole("button", { name: /No, it didn.t happen/ }).click();
  await expect(mine.locator(".pill")).toHaveText("Didn't happen");
  await expect(mine.getByRole("button", { name: "Submit feedback" })).toHaveCount(0);
});

test("an admin ruling that it happened opens the rating, and admins see it on the case", async ({
  founder,
  advisor,
  admin,
}) => {
  // The founder said no, the advisor yes; an admin ruled it happened.
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    advisorMet: true,
    founderMet: false,
    adminMet: true,
  });
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine.locator(".pill")).toHaveText("Admin ruled");
  await mine.getByRole("button", { name: "2 stars" }).click();
  await mine.getByPlaceholder(/was the advice useful/i).fill("Ran out of time.");
  await mine.getByRole("button", { name: "Submit feedback" }).click();
  await expect(mine).toContainText("Your feedback");
  expect((await row(request.id)).founderRating).toBe(2);

  // An open conflict case shows the founder's feedback next to the advisor's.
  const conflict = await pastMeeting(advisor.row.id, founder.row.id, {
    advisorMet: false,
    founderMet: true,
  });
  await db().meetingRequest.update({
    where: { id: conflict.request.id },
    data: { founderRating: 4, founderFeedback: "We did meet, it was useful." },
  });
  await db().adminNotification.create({
    data: {
      type: "MEETING_CONFLICT",
      message: "Created by the end-to-end test suite.",
      meetingRequestId: conflict.request.id,
    },
  });
  await admin.page.goto("/admin/conflicts");
  await expect(
    admin.page.locator("article.adm-case", { hasText: conflict.topic })
  ).toContainText("Founder feedback (4/5): We did meet, it was useful.");
});

test("the server refuses feedback once a ruling says it didn't happen", async ({
  founder,
  advisor,
}) => {
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    founderMet: true,
  });
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine.getByRole("button", { name: "Submit feedback" })).toBeVisible();

  // An admin rules behind the open page, so its form is stale.
  await db().meetingRequest.update({ where: { id: request.id }, data: { adminMet: false } });
  await mine.getByRole("button", { name: "4 stars" }).click();
  await mine.getByPlaceholder(/was the advice useful/i).fill("Good.");
  await mine.getByRole("button", { name: "Submit feedback" }).click();
  await expect(mine).toContainText("Feedback isn't open for this meeting.");
  expect((await row(request.id)).founderRating).toBeNull();
});

test("the server takes feedback only once", async ({ founder, advisor }) => {
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    founderMet: true,
  });
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine.getByRole("button", { name: "Submit feedback" })).toBeVisible();

  // Feedback arrives from another tab while this one is open.
  await db().meetingRequest.update({
    where: { id: request.id },
    data: { founderRating: 5, founderFeedback: "First answer." },
  });
  await mine.getByRole("button", { name: "1 star", exact: true }).click();
  await mine.getByPlaceholder(/was the advice useful/i).fill("Second answer.");
  await mine.getByRole("button", { name: "Submit feedback" }).click();
  await expect(mine).toContainText("You've already left feedback for this meeting.");
  expect(await row(request.id)).toMatchObject({
    founderRating: 5,
    founderFeedback: "First answer.",
  });
});

test("a founder can't rate someone else's meeting: the server refuses", async ({
  founder,
  advisor,
}) => {
  const someoneElse = await db().founder.create({
    data: {
      name: "E2E Other Founder",
      email: `e2e-other-founder-${Date.now()}@e2e.example.com`,
      company: "Other Co",
      about: "Created by the end-to-end test suite.",
    },
  });
  try {
    const target = await pastMeeting(advisor.row.id, someoneElse.id, { founderMet: true });
    const { topic } = await pastMeeting(advisor.row.id, founder.row.id, { founderMet: true });

    await founder.page.goto("/founder/meetings");
    const mine = card(founder.page, topic);
    await mine.getByRole("button", { name: "4 stars" }).click();
    await mine.getByPlaceholder(/was the advice useful/i).fill("Not mine to rate.");
    // Aim the form at the other founder's meeting (after typing, which re-renders it).
    await mine
      .locator('form:has(textarea[name="feedback"]) input[name="requestId"]')
      .evaluate((input, id) => ((input as HTMLInputElement).value = id), target.request.id);
    await mine.getByRole("button", { name: "Submit feedback" }).click();
    await expect(mine).toContainText("Meeting not found.");
    expect((await row(target.request.id)).founderRating).toBeNull();
  } finally {
    await db().meetingRequest.deleteMany({ where: { founderId: someoneElse.id } });
    await db().founder.delete({ where: { id: someoneElse.id } });
  }
});

test("previewing a founder can't leave feedback: the server refuses", async ({
  admin,
  founder,
  advisor,
}) => {
  const { topic, request } = await pastMeeting(advisor.row.id, founder.row.id, {
    founderMet: true,
  });
  const memberRowLocator = await memberRow(admin.page, "founder", founder.email);
  await memberRowLocator.getByRole("button", { name: "View as" }).click();
  await expect(admin.page.locator(".preview-bar")).toBeVisible();

  await admin.page.goto("/founder/meetings");
  const c = card(admin.page, topic);
  await c.getByRole("button", { name: "4 stars" }).dispatchEvent("click");
  await c.getByPlaceholder(/was the advice useful/i).fill("Preview should not save.");
  await c.getByRole("button", { name: "Submit feedback" }).dispatchEvent("click");
  await expect(c).toContainText("You're previewing as an admin, so changes are disabled.");
  expect((await row(request.id)).founderRating).toBeNull();
});

test("Members shows each person's all-time rating, linked to their meetings", async ({
  admin,
  advisor,
  otherAdvisor,
  founder,
}) => {
  // Founders rated the advisor 4 and 5; the advisor rated the founder 3.
  for (const [founderRating, advisorRating] of [
    [4, 3],
    [5, null],
  ] as const) {
    const { request } = await pastMeeting(advisor.row.id, founder.row.id, {
      advisorMet: true,
      founderMet: true,
    });
    await db().meetingRequest.update({
      where: { id: request.id },
      data: {
        founderRating,
        founderFeedback: "Helpful",
        advisorRating,
        advisorFeedback: advisorRating && "Prepared",
      },
    });
  }

  const rated = (
    await memberRow(admin.page, "advisor", advisor.email)
  ).getByTestId("member-rating");
  await expect(rated).toContainText("4.5");
  await expect(rated).toContainText("2 ratings");
  await expect(
    (await memberRow(admin.page, "advisor", otherAdvisor.email)).getByTestId(
      "member-rating",
    ),
  ).toHaveText("—");

  const founderRated = (
    await memberRow(admin.page, "founder", founder.email)
  ).getByTestId("member-rating");
  await expect(founderRated).toContainText("3.0");
  await expect(founderRated).toContainText("1 rating");

  // The count links to that person's meetings in Activity, across all months.
  await founderRated.getByRole("link", { name: "1 rating" }).click();
  await expect(admin.page).toHaveURL(
    new RegExp(`/admin/activity\\?month=all&founder=${founder.row.id}$`),
  );
  await expect(admin.page.getByText("Advisor rated 3/5")).toBeVisible();
});
