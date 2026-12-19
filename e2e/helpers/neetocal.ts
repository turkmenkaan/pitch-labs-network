import { randomBytes } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { REQUEST_ID_FIELD, signBody } from "../../lib/neetocal";

// Fake NeetoCal webhooks, shaped like the real ones, signed with the secret
// the test server runs with (see playwright.config.ts).
export const workspace = () => process.env.NEETOCAL_WORKSPACE!;
const secret = () => process.env.NEETOCAL_WEBHOOK_SECRET!;

export const newBookingSid = () => `e2e${randomBytes(4).toString("hex")}`;
export const newSlug = () => `e2e-${randomBytes(4).toString("hex")}`;

const meetingTime = (d: Date) =>
  d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");

export function bookingWebhook(o: {
  method?: "create" | "update";
  sid: string;
  slug: string;
  requestId?: string | null;
  startsAt: Date;
  roomUrl?: string | null;
  initiatedBy?: "host" | "client";
}) {
  return {
    webhook: {
      source: "neetoCal",
      method: o.method ?? "create",
      sid: o.sid,
      name: "E2E Founder",
      email: "founder@example.com",
      room_url: o.roomUrl === undefined ? "https://meet.google.com/e2e-test-abc" : o.roomUrl,
      status: "confirmed",
      details: [
        { field: "Name", value: "E2E Founder", type: "name", field_code: "name" },
        ...(o.requestId
          ? [{ field: "Pitch Labs request ID", value: o.requestId, type: "text", field_code: REQUEST_ID_FIELD }]
          : []),
      ],
      time_zone: "America/New_York",
      metadata: {
        meeting_time: meetingTime(o.startsAt),
        scheduling_link: `https://${workspace()}.neetocal.com/${o.slug}`,
      },
      ...(o.initiatedBy && {
        reschedule_details: { initiated_by: o.initiatedBy, time_changed: true },
      }),
    },
  };
}

export function cancelWebhook(o: { sid: string; reason?: string; by: "host" | "client" }) {
  return {
    webhook: {
      source: "neetoCal",
      method: "cancel",
      sid: o.sid,
      cancel_reason: o.reason ?? null,
      canceller: { name: "Someone", email: "someone@example.com", type: o.by },
    },
  };
}

// Posts a webhook. By default it is signed correctly; pass `signature` to send
// a bad one (null sends none).
export async function sendWebhook(
  request: APIRequestContext,
  body: unknown,
  options: { signature?: string | null; rawBody?: string } = {}
) {
  const raw = options.rawBody ?? JSON.stringify(body);
  const signature =
    options.signature === undefined ? signBody(JSON.stringify(body), secret()) : options.signature;
  const response = await request.post("/api/neetocal/webhook", {
    data: raw,
    headers: {
      "content-type": "application/json",
      ...(signature ? { "x-neeto-webhook-signature": signature } : {}),
    },
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), outcome: (json?.outcome ?? null) as string | null };
}
