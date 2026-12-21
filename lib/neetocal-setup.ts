// Sets an advisor up on NeetoCal from Admin > Members, in as many clicks as it
// takes:
//   1. invite them to the workspace (NeetoCal emails them);
//   2. once they've connected their Google Calendar, create their booking page
//      from the Pitch Labs template, which carries the 1-hour length, Google
//      Meet and the hidden request ID question.
// NeetoCal refuses a Google Meet page until the host has connected Google, so
// step 2 can't happen before they've done their part. Each click picks up
// wherever things stand; nothing about the progress is stored here.
import { bookingPageSlug, neetoApi, neetoFetch, type ApiResult } from "./neetocal";

export type SetupOutcome =
  | { kind: "linked"; slug: string; invited: boolean; reused: boolean }
  | { kind: "waiting"; invited: boolean }
  | { kind: "error"; message: string };

export function neetoTemplateId(): string | null {
  return process.env.NEETOCAL_TEMPLATE_ID?.trim() || null;
}

// Whether the "Set up NeetoCal" button can work on this site.
export function neetoSetupReady(): boolean {
  return !!neetoApi() && !!neetoTemplateId();
}

const ok = (r: ApiResult) => r.status >= 200 && r.status < 300;
const errorText = (r: ApiResult) =>
  typeof r.body.error === "string" ? r.body.error.trim() : "";
const failed = (what: string, r: ApiResult): SetupOutcome => ({
  kind: "error",
  message:
    r.status === 0
      ? `Couldn't reach NeetoCal to ${what}. Try again in a minute.`
      : `NeetoCal couldn't ${what}: ${errorText(r) || `HTTP ${r.status}`}`,
});

type Row = Record<string, unknown>;
const rows = (r: ApiResult, key: string): Row[] =>
  Array.isArray(r.body[key]) ? (r.body[key] as Row[]) : [];

export async function setUpBookingPage(advisor: {
  name: string;
  email: string;
}): Promise<SetupOutcome> {
  const api = neetoApi();
  const template = neetoTemplateId();
  if (!api || !template) {
    return {
      kind: "error",
      message:
        "NeetoCal setup isn't configured on this site (it needs NEETOCAL_API_KEY and NEETOCAL_TEMPLATE_ID).",
    };
  }
  const email = advisor.email.trim().toLowerCase();

  // 1. In the workspace? If not, invite them.
  const members = await neetoFetch(
    api,
    "GET",
    `/team-members?email=${encodeURIComponent(email)}`
  );
  if (!ok(members)) return failed("look up the advisor", members);
  const isMember = rows(members, "team_members").some(
    (m) => String(m.email ?? "").toLowerCase() === email
  );
  let invited = false;
  if (!isMember) {
    const add = await neetoFetch(api, "POST", "/team-members", {
      emails: [email],
      send_invitation_email: "true",
    });
    if (!ok(add)) return failed("invite the advisor", add);
    invited = true;
  }

  // 2. A page we made for them before (say the link wasn't saved) is reused.
  //    Only our own link pattern counts: NeetoCal's default page for a new
  //    member is not made from the template, so it is never linked.
  const base = bookingPageSlug(advisor.name);
  const ours = new RegExp(`^${base}(-\\d+)?$`);
  const hosted = await neetoFetch(
    api,
    "GET",
    `/meetings?host_email=${encodeURIComponent(email)}`
  );
  if (!ok(hosted)) return failed("list the advisor's booking pages", hosted);
  const existing = rows(hosted, "meetings").find(
    (m) => typeof m.slug === "string" && ours.test(m.slug) && m.is_template !== true
  );
  if (existing) {
    return { kind: "linked", slug: String(existing.slug), invited, reused: true };
  }

  // 3. Create it from the template, with the next free link.
  for (const slug of [base, ...[2, 3, 4, 5].map((n) => `${base}-${n}`)]) {
    const made = await neetoFetch(api, "POST", "/meetings", {
      template_id: template,
      name: `Meeting with ${advisor.name.trim()}`,
      slug,
      hosts: [email],
      duration: 60,
    });
    if (ok(made)) {
      const meeting = made.body.meeting as Row | undefined;
      const saved = typeof meeting?.slug === "string" ? meeting.slug : slug;
      return { kind: "linked", slug: saved, invited, reused: false };
    }
    const why = errorText(made);
    if (made.status === 422 && /already been taken/i.test(why)) continue;
    // The host hasn't connected Google yet, so NeetoCal can't add Meet links.
    if (made.status === 422 && /not connected/i.test(why)) {
      return { kind: "waiting", invited };
    }
    return failed("create the booking page", made);
  }
  return {
    kind: "error",
    message: `The links ${base} to ${base}-5 are all taken in NeetoCal. Create the page there and paste its link instead.`,
  };
}
