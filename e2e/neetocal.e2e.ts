// NeetoCal booking: founders book a time on their advisor's NeetoCal page, and
// NeetoCal's signed webhooks keep the meeting in step. The real NeetoCal page
// can't be driven in a test, so the tests post the webhooks it would send.
import { fmtMeetingTime } from "../lib/format";
import { REQUEST_ID_FIELD } from "../lib/neetocal";
import { db, expect, test } from "./fixtures";
import { createRequest, uniqueTopic } from "./helpers/data";
import { card, enterAgreedTime } from "./helpers/flows";
import { memberRow, openEdit } from "./helpers/members";
import {
  bookingWebhook,
  cancelWebhook,
  newBookingSid,
  newSlug,
  sendWebhook,
  workspace,
} from "./helpers/neetocal";

const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 24 * 60 * 60 * 1000);
  d.setUTCMinutes(0, 0, 0);
  return d;
};

// An advisor with a NeetoCal page, and an accepted meeting that needs a time.
async function bookableMeeting(advisorId: string, founderId: string, label = "NeetoCal") {
  const slug = newSlug();
  await db().advisor.update({ where: { id: advisorId }, data: { neetoCalSlug: slug } });
  const topic = uniqueTopic(label);
  const request = await createRequest({ advisorId, founderId, topic, status: "ACCEPTED" });
  return { slug, topic, request };
}

const stored = (id: string) => db().meetingRequest.findUniqueOrThrow({ where: { id } });

test("a founder books on the advisor's NeetoCal page and the meeting is confirmed on both sides", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, topic, request } = await bookableMeeting(advisor.row.id, founder.row.id);

  // The founder's card shows the advisor's booking page, with their details
  // and this meeting's ID filled in.
  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine).toContainText("Book a time on");
  const frame = mine.locator("iframe.neeto-embed");
  const src = new URL((await frame.getAttribute("src"))!);
  expect(src.origin + src.pathname).toBe(`https://${workspace()}.neetocal.com/${slug}`);
  expect(src.searchParams.get(REQUEST_ID_FIELD)).toBe(request.id);
  expect(src.searchParams.get("email")).toBe(founder.email);
  expect(src.searchParams.get("name")).toBe(founder.row.name);

  // The advisor is told the founder has their booking link, and the app's own
  // time forms wait behind "Propose times instead".
  await advisor.page.goto("/advisor");
  const waiting = card(advisor.page, topic);
  await expect(waiting.locator(".pill")).toHaveText("Waiting on founder");
  await expect(advisor.page.getByText("0 need action")).toBeVisible();
  await expect(waiting).toContainText("has your NeetoCal booking link");
  await expect(waiting.getByRole("link", { name: "See your booking page" })).toHaveAttribute(
    "href",
    `https://${workspace()}.neetocal.com/${slug}`
  );
  const propose = waiting.getByRole("button", { name: "Propose times", exact: true });
  await expect(propose).toBeHidden();
  await waiting.getByText("Propose times instead").click();
  await expect(propose).toBeVisible();

  // NeetoCal reports the booking.
  const sid = newBookingSid();
  const startsAt = inDays(3);
  const sent = await sendWebhook(
    api,
    bookingWebhook({ sid, slug, requestId: request.id, startsAt })
  );
  expect(sent).toEqual({ status: 200, outcome: "booked" });

  // The founder's open page picks it up on its own.
  await expect(mine.locator(".pill")).toHaveText("Upcoming");
  await expect(mine).toContainText(fmtMeetingTime(startsAt, { weekday: true }));
  await expect(mine.getByRole("link", { name: "Join video call" })).toHaveAttribute(
    "href",
    "https://meet.google.com/e2e-test-abc"
  );
  await expect(mine.getByRole("link", { name: "Reschedule on NeetoCal" })).toHaveAttribute(
    "href",
    `https://${workspace()}.neetocal.com/booking/${sid}`
  );
  await expect(mine.locator("iframe")).toHaveCount(0);

  // The advisor reschedules in NeetoCal, not with the app's own form.
  await advisor.page.reload();
  const theirs = card(advisor.page, topic);
  await expect(theirs.locator(".pill")).toHaveText("Upcoming");
  await expect(theirs.getByRole("link", { name: "Reschedule in NeetoCal" })).toHaveAttribute(
    "href",
    `https://${workspace()}.neetocal.com/admin/bookings/${sid}`
  );
  await expect(theirs.getByRole("button", { name: "Reschedule" })).toHaveCount(0);

  expect(await stored(request.id)).toMatchObject({
    neetoBookingSid: sid,
    scheduledAt: startsAt,
    meetingUrl: "https://meet.google.com/e2e-test-abc",
  });

  // The same webhook again (NeetoCal retries) changes nothing.
  expect(
    (await sendWebhook(api, bookingWebhook({ sid, slug, requestId: request.id, startsAt })))
      .outcome
  ).toBe("unchanged");
});

test("without a NeetoCal page, founders agree a time in the app as before", async ({
  founder,
  advisor,
}) => {
  const topic = uniqueTopic("No NeetoCal");
  await createRequest({
    advisorId: advisor.row.id,
    founderId: founder.row.id,
    topic,
    status: "ACCEPTED",
  });

  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine).toContainText("Agree a time with");
  await expect(mine.getByRole("button", { name: "Propose times" })).toBeVisible();
  await expect(mine.locator("iframe")).toHaveCount(0);
});

test("webhooks without a valid signature are refused and change nothing", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const body = bookingWebhook({
    sid: newBookingSid(),
    slug,
    requestId: request.id,
    startsAt: inDays(2),
  });

  expect((await sendWebhook(api, body, { signature: null })).status).toBe(401);
  expect((await sendWebhook(api, body, { signature: "sha256=" + "0".repeat(64) })).status).toBe(
    401
  );
  // Signed, but the body was changed on the way.
  const tampered = JSON.stringify(body).replace(request.id, "someone-else");
  expect((await sendWebhook(api, body, { rawBody: tampered })).status).toBe(401);

  expect(await stored(request.id)).toMatchObject({ scheduledAt: null, neetoBookingSid: null });
});

test("a booking that doesn't belong to an open meeting is ignored", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const book = (o: { slug?: string; requestId?: string | null }) =>
    sendWebhook(
      api,
      bookingWebhook({
        sid: newBookingSid(),
        slug: o.slug ?? slug,
        requestId: o.requestId === undefined ? request.id : o.requestId,
        startsAt: inDays(2),
      })
    );

  // Booked on someone else's page with this meeting's ID.
  expect(await book({ slug: newSlug() })).toEqual({
    status: 200,
    outcome: "ignored: not a booking for this meeting",
  });
  // Booked straight on the advisor's page, outside the app.
  expect((await book({ requestId: null })).outcome).toBe("ignored: no request id");
  // A made-up meeting.
  expect((await book({ requestId: "not-a-meeting" })).outcome).toBe(
    "ignored: not a booking for this meeting"
  );
  expect(await stored(request.id)).toMatchObject({ scheduledAt: null, neetoBookingSid: null });

  // A meeting that is no longer open: the booking is turned away.
  await db().meetingRequest.update({
    where: { id: request.id },
    data: { status: "CANCELLED", cancelledBy: "founder", cancelReason: "Changed plans." },
  });
  expect((await book({})).outcome).toBe("refused: meeting not open");
  expect(await stored(request.id)).toMatchObject({ scheduledAt: null, neetoBookingSid: null });
});

test("a second booking for a meeting that already has one is turned away", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const first = newBookingSid();
  const startsAt = inDays(2);
  await sendWebhook(api, bookingWebhook({ sid: first, slug, requestId: request.id, startsAt }));

  const second = await sendWebhook(
    api,
    bookingWebhook({ sid: newBookingSid(), slug, requestId: request.id, startsAt: inDays(4) })
  );
  expect(second.outcome).toBe("refused: meeting already booked");
  expect(await stored(request.id)).toMatchObject({ neetoBookingSid: first, scheduledAt: startsAt });
});

test("rescheduling in NeetoCal moves the meeting", async ({ founder, advisor, request: api }) => {
  const { slug, topic, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const sid = newBookingSid();
  await sendWebhook(api, bookingWebhook({ sid, slug, requestId: request.id, startsAt: inDays(2) }));

  const moved = inDays(5);
  const sent = await sendWebhook(
    api,
    bookingWebhook({
      method: "update",
      sid,
      slug,
      requestId: request.id,
      startsAt: moved,
      initiatedBy: "host",
    })
  );
  expect(sent.outcome).toBe("rescheduled");
  expect((await stored(request.id)).scheduledAt).toEqual(moved);

  await founder.page.goto("/founder/meetings");
  await expect(card(founder.page, topic)).toContainText(fmtMeetingTime(moved, { weekday: true }));
});

test("cancelling in NeetoCal cancels the meeting", async ({ founder, advisor, request: api }) => {
  const { slug, topic, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const sid = newBookingSid();
  await sendWebhook(api, bookingWebhook({ sid, slug, requestId: request.id, startsAt: inDays(2) }));

  const sent = await sendWebhook(
    api,
    cancelWebhook({ sid, by: "client", reason: "Something came up at work." })
  );
  expect(sent.outcome).toBe("cancelled");

  await founder.page.goto("/founder/meetings");
  const mine = card(founder.page, topic);
  await expect(mine.locator(".pill")).toHaveText("Cancelled");
  await expect(mine).toContainText("You cancelled this meeting.");
  await expect(mine).toContainText("Something came up at work.");
  expect(await stored(request.id)).toMatchObject({
    status: "CANCELLED",
    cancelledBy: "founder",
    meetingUrl: null,
  });

  // A late duplicate does nothing.
  expect((await sendWebhook(api, cancelWebhook({ sid, by: "host" }))).outcome).toBe(
    "ignored: meeting not cancellable"
  );
});

test("a NeetoCal booking cancelled in the app stays cancelled when NeetoCal echoes it", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, topic, request } = await bookableMeeting(advisor.row.id, founder.row.id);
  const sid = newBookingSid();
  await sendWebhook(api, bookingWebhook({ sid, slug, requestId: request.id, startsAt: inDays(2) }));

  await advisor.page.goto("/advisor");
  const meeting = card(advisor.page, topic);
  await meeting.getByText("Cancel meeting", { exact: true }).click();
  await meeting.getByLabel(/^Reason/).fill("Travelling that week.");
  await meeting.getByRole("button", { name: "Yes, cancel meeting" }).click();
  await expect.poll(async () => (await stored(request.id)).status).toBe("CANCELLED");

  // NeetoCal's own cancel webhook comes back after the app cancelled it.
  expect((await sendWebhook(api, cancelWebhook({ sid, by: "host" }))).outcome).toBe(
    "ignored: meeting not cancellable"
  );
  expect(await stored(request.id)).toMatchObject({
    status: "CANCELLED",
    cancelledBy: "advisor",
    cancelReason: "Travelling that week.",
  });
});

test("the server refuses to re-time a meeting booked through NeetoCal", async ({
  founder,
  advisor,
  request: api,
}) => {
  const { slug, topic, request } = await bookableMeeting(advisor.row.id, founder.row.id);

  // The advisor's page still offers to enter a time when the booking lands.
  await advisor.page.goto("/advisor");
  const meeting = card(advisor.page, topic);
  await expect(meeting.locator(".pill")).toHaveText("Waiting on founder");
  await meeting.getByText("Propose times instead").click();
  const startsAt = inDays(2);
  await sendWebhook(
    api,
    bookingWebhook({ sid: newBookingSid(), slug, requestId: request.id, startsAt })
  );

  await enterAgreedTime(meeting, inDays(6));
  await expect(meeting).toContainText("booked through NeetoCal");
  expect((await stored(request.id)).scheduledAt).toEqual(startsAt);
});

test.describe("an admin sets an advisor's NeetoCal page", () => {
  test("a page from our workspace is saved and logged; anything else is refused", async ({
    admin,
    advisor,
  }) => {
    const row = await memberRow(admin.page, "advisor", advisor.email);
    const form = await openEdit(row);
    const field = form.getByLabel("NeetoCal booking page");

    await field.fill("https://calendly.com/someone");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status")).toContainText(`https://${workspace()}.neetocal.com/`);
    expect((await db().advisor.findUniqueOrThrow({ where: { id: advisor.row.id } })).neetoCalSlug).toBeNull();

    const slug = newSlug();
    await field.fill(`https://${workspace()}.neetocal.com/${slug}`);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status")).toContainText("Saved.");
    expect((await db().advisor.findUniqueOrThrow({ where: { id: advisor.row.id } })).neetoCalSlug).toBe(slug);

    await admin.page.goto("/admin/audit");
    await expect(admin.page.getByText(`NeetoCal page none → ${slug}`)).toBeVisible();

    // Clearing it turns NeetoCal off for this advisor.
    const again = await openEdit(await memberRow(admin.page, "advisor", advisor.email));
    await expect(again.getByLabel("NeetoCal booking page")).toHaveValue(
      `https://${workspace()}.neetocal.com/${slug}`
    );
    await again.getByLabel("NeetoCal booking page").fill("");
    await again.getByRole("button", { name: "Save" }).click();
    await expect(again.getByRole("status")).toContainText("Saved.");
    expect((await db().advisor.findUniqueOrThrow({ where: { id: advisor.row.id } })).neetoCalSlug).toBeNull();
  });
});
