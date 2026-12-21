// NeetoCal: founders book a time on their advisor's NeetoCal page instead of
// trading proposed times. This file holds the pure parts (URLs, the webhook
// signature and payload) plus the one outgoing call, cancelling a booking.
// What a webhook does to a meeting lives in lib/neetocal-sync.ts.
//
// Settings (all optional; without them nobody sees NeetoCal):
//   NEETOCAL_WORKSPACE       workspace subdomain, e.g. "pitch-labs-network"
//   NEETOCAL_WEBHOOK_SECRET  the secret set on the NeetoCal webhook
//   NEETOCAL_API_KEY         a "General" API key, used to cancel bookings and
//                            to set advisors up (lib/neetocal-setup.ts)
//   NEETOCAL_TEMPLATE_ID     the template new advisor pages are made from
//   NEETOCAL_API_URL         tests only: a stand-in for NeetoCal's API
import { createHmac, timingSafeEqual } from "node:crypto";

// Field code of the hidden booking question that carries our meeting request
// ID. Each advisor's NeetoCal page needs a question with this code.
export const REQUEST_ID_FIELD = "pln_request_id";

export function neetoWorkspace(): string | null {
  const ws = process.env.NEETOCAL_WORKSPACE?.trim().toLowerCase();
  return ws && /^[a-z0-9-]+$/.test(ws) ? ws : null;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

// An admin pastes the advisor's booking page link. Accepts the full link to a
// page in our workspace (or just its slug); "" clears it.
export function parseBookingPage(
  raw: string,
  workspace: string | null
): { slug: string | null } | { error: string } {
  const text = raw.trim();
  if (!text) return { slug: null };
  if (!workspace) {
    return { error: "NeetoCal isn't set up on this site (NEETOCAL_WORKSPACE is missing)." };
  }
  if (SLUG.test(text.toLowerCase()) && !text.includes(".")) {
    return { slug: text.toLowerCase() };
  }
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: "Paste the full NeetoCal booking page link." };
  }
  const host = `${workspace}.neetocal.com`;
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== host) {
    return { error: `Use a booking page link from https://${host}/…` };
  }
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 1 || !SLUG.test(parts[0].toLowerCase())) {
    return { error: "That link isn't a NeetoCal booking page." };
  }
  return { slug: parts[0].toLowerCase() };
}

// The link we give a new advisor's page: "pitch-labs-jane-doe". It must not
// look like NeetoCal's own default page for a new member ("meeting-with-jane-doe",
// on Jitsi for 30 minutes), or setup would take that page for one of ours.
export function bookingPageSlug(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `pitch-labs-${words || "member"}`;
}

export const bookingPageLink = (workspace: string, slug: string) =>
  `https://${workspace}.neetocal.com/${slug}`;

// The page a founder books on, with their name, email and the request ID
// filled in. NeetoCal reads question answers from query parameters named by
// field code; the request ID question is hidden on the page.
export function bookingPageUrl(
  workspace: string,
  slug: string,
  prefill: { name: string; email: string; requestId: string }
): string {
  const u = new URL(bookingPageLink(workspace, slug));
  u.searchParams.set("name", prefill.name);
  u.searchParams.set("email", prefill.email);
  u.searchParams.set(REQUEST_ID_FIELD, prefill.requestId);
  return u.toString();
}

// Where each side manages a booking that already exists.
export const clientBookingUrl = (workspace: string, sid: string) =>
  `https://${workspace}.neetocal.com/booking/${encodeURIComponent(sid)}`;
export const adminBookingUrl = (workspace: string, sid: string) =>
  `https://${workspace}.neetocal.com/admin/bookings/${encodeURIComponent(sid)}`;

// --- Webhook signature -------------------------------------------------------
// NeetoCal signs the raw body: x-neeto-webhook-signature: sha256=<hex HMAC-SHA256>.
export const SIGNATURE_HEADER = "x-neeto-webhook-signature";

export function signBody(rawBody: string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifySignature(
  rawBody: string,
  header: string | null,
  secret: string
): boolean {
  if (!header || !secret) return false;
  const expected = Buffer.from(signBody(rawBody, secret));
  const given = Buffer.from(header.trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// --- Webhook payload ---------------------------------------------------------
export type Side = "advisor" | "founder";

export type BookingEvent =
  | {
      kind: "booked" | "rescheduled";
      sid: string;
      slug: string | null;
      requestId: string | null;
      startsAt: Date;
      roomUrl: string | null;
      // Who moved it, for a reschedule ("host" is the advisor).
      by: Side | null;
    }
  | {
      kind: "cancelled";
      sid: string;
      reason: string | null;
      by: Side | null;
    }
  | { kind: "ignored"; reason: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

// "host" is whoever owns the page (the advisor, or a workspace admin acting for
// them); "client" is the person who booked.
const sideOf = (type: unknown): Side | null =>
  type === "host" ? "advisor" : type === "client" ? "founder" : null;

// metadata.meeting_time looks like "2026-12-19 23:00:00 UTC".
export function parseMeetingTime(raw: unknown): Date | null {
  const t = str(raw);
  const m = t?.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function slugOf(schedulingLink: unknown): string | null {
  const link = str(schedulingLink);
  if (!link) return null;
  try {
    const parts = new URL(link).pathname.split("/").filter(Boolean);
    return parts.length === 1 ? parts[0].toLowerCase() : null;
  } catch {
    return null;
  }
}

function requestIdOf(details: unknown): string | null {
  if (!Array.isArray(details)) return null;
  const answer = details.find((d) => isObj(d) && d.field_code === REQUEST_ID_FIELD);
  return isObj(answer) ? str(answer.value) : null;
}

export function parseWebhook(body: unknown): BookingEvent {
  const w = isObj(body) && isObj(body.webhook) ? body.webhook : null;
  if (!w) return { kind: "ignored", reason: "not a NeetoCal webhook" };
  const sid = str(w.sid);
  if (!sid) return { kind: "ignored", reason: "no booking id" };

  if (w.method === "cancel") {
    const canceller = isObj(w.canceller) ? w.canceller : {};
    return {
      kind: "cancelled",
      sid,
      reason: str(w.cancel_reason),
      by: sideOf(canceller.type),
    };
  }

  if (w.method === "create" || w.method === "update") {
    const metadata = isObj(w.metadata) ? w.metadata : {};
    const startsAt = parseMeetingTime(metadata.meeting_time);
    if (!startsAt) return { kind: "ignored", reason: "no meeting time" };
    const reschedule = isObj(w.reschedule_details) ? w.reschedule_details : {};
    return {
      kind: w.method === "create" ? "booked" : "rescheduled",
      sid,
      slug: slugOf(metadata.scheduling_link),
      requestId: requestIdOf(w.details),
      startsAt,
      roomUrl: str(w.room_url),
      by: sideOf(reschedule.initiated_by),
    };
  }

  return { kind: "ignored", reason: `unhandled event "${String(w.method)}"` };
}

// --- Outgoing API calls --------------------------------------------------------
// Null without a workspace and API key: nothing is sent.
export function neetoApi(): { base: string; key: string } | null {
  const workspace = neetoWorkspace();
  const key = process.env.NEETOCAL_API_KEY?.trim();
  if (!workspace || !key) return null;
  const base =
    process.env.NEETOCAL_API_URL?.trim().replace(/\/+$/, "") ||
    `https://${workspace}.neetocal.com/api/external/v2`;
  return { base, key };
}

export type ApiResult = { status: number; body: Record<string, unknown> };

// One JSON call. Network failures come back as status 0.
export async function neetoFetch(
  api: { base: string; key: string },
  method: string,
  path: string,
  body?: unknown
): Promise<ApiResult> {
  try {
    const res = await fetch(api.base + path, {
      method,
      headers: { "X-Api-Key": api.key, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = {};
    }
    return { status: res.status, body: isObj(parsed) ? parsed : {} };
  } catch (e) {
    console.error(`[neetocal] ${method} ${path} failed:`, e);
    return { status: 0, body: {} };
  }
}

// --- Cancel a booking ---------------------------------------------------------
// Best effort: the meeting is already cancelled on our side, and NeetoCal's own
// cancel webhook comes back as a no-op. Without an API key (tests, local
// development) nothing is sent.
export async function cancelBooking(sid: string, reason: string): Promise<boolean> {
  const api = neetoApi();
  if (!api) {
    console.info(`[neetocal] not configured; would cancel booking ${sid}: ${reason}`);
    return false;
  }
  const res = await neetoFetch(api, "PATCH", `/bookings/${encodeURIComponent(sid)}`, {
    status: "cancelled",
    cancel_reason: reason,
  });
  if (res.status < 200 || res.status >= 300) {
    console.error(`[neetocal] cancelling booking ${sid} failed: HTTP ${res.status}`);
    return false;
  }
  return true;
}
