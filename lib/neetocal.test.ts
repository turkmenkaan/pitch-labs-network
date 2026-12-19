import { describe, expect, it } from "vitest";
import {
  bookingPageSlug,
  bookingPageUrl,
  parseBookingPage,
  parseMeetingTime,
  parseWebhook,
  REQUEST_ID_FIELD,
  signBody,
  verifySignature,
} from "./neetocal";

// Shapes trimmed from real NeetoCal webhooks (test bookings, Dec 2026).
const created = {
  webhook: {
    source: "neetoCal",
    method: "create",
    sid: "h5nqrdy",
    email: "founder@example.com",
    room_url: "https://meet.google.com/acp-dazj-uid",
    status: "confirmed",
    details: [
      { field: "Name", value: "Test Founder", type: "name", field_code: "name" },
      { field: "Email", value: "founder@example.com", type: "email", field_code: "email" },
      { field: "Pitch Labs request ID", value: "req_123", type: "text", field_code: "pln_request_id" },
    ],
    time_zone: "America/New_York",
    metadata: {
      meeting_time: "2026-12-19 23:00:00 UTC",
      scheduling_link: "https://pitch-labs-network.neetocal.com/meeting-with-kaan-turkmen",
    },
  },
};

const rescheduled = {
  webhook: {
    ...created.webhook,
    method: "update",
    metadata: { ...created.webhook.metadata, meeting_time: "2026-12-20 15:00:00 UTC" },
    reschedule_details: { initiated_by: "host", time_changed: true },
  },
};

const cancelled = {
  webhook: {
    source: "neetoCal",
    method: "cancel",
    sid: "h5nqrdy",
    cancel_reason: "Something came up",
    canceller: { name: "Test Founder", email: "founder@example.com", type: "client" },
  },
};

describe("parseWebhook", () => {
  it("reads a booking: id, page, request ID, time and call link", () => {
    expect(parseWebhook(created)).toEqual({
      kind: "booked",
      sid: "h5nqrdy",
      slug: "meeting-with-kaan-turkmen",
      requestId: "req_123",
      startsAt: new Date("2026-12-19T23:00:00Z"),
      roomUrl: "https://meet.google.com/acp-dazj-uid",
      by: null,
    });
  });

  it("reads a reschedule and who moved it", () => {
    expect(parseWebhook(rescheduled)).toMatchObject({
      kind: "rescheduled",
      startsAt: new Date("2026-12-20T15:00:00Z"),
      by: "advisor",
    });
  });

  it("reads a cancellation and who cancelled", () => {
    expect(parseWebhook(cancelled)).toEqual({
      kind: "cancelled",
      sid: "h5nqrdy",
      reason: "Something came up",
      by: "founder",
    });
  });

  it("has no request ID for a booking made outside the app", () => {
    const outside = {
      webhook: { ...created.webhook, details: created.webhook.details.slice(0, 2) },
    };
    expect(parseWebhook(outside)).toMatchObject({ kind: "booked", requestId: null });
  });

  it("ignores anything else", () => {
    expect(parseWebhook(null).kind).toBe("ignored");
    expect(parseWebhook({ webhook: { method: "create" } }).kind).toBe("ignored");
    expect(parseWebhook({ webhook: { ...created.webhook, method: "spot_updated" } }).kind).toBe(
      "ignored"
    );
    const noTime = { webhook: { ...created.webhook, metadata: {} } };
    expect(parseWebhook(noTime).kind).toBe("ignored");
  });
});

describe("parseMeetingTime", () => {
  it("reads NeetoCal's UTC timestamp", () => {
    expect(parseMeetingTime("2026-12-20 01:30:00 UTC")).toEqual(new Date("2026-12-20T01:30:00Z"));
  });
  it("refuses anything else", () => {
    expect(parseMeetingTime("2026-12-20T01:30:00Z")).toBeNull();
    expect(parseMeetingTime("2026-13-45 99:00:00 UTC")).toBeNull();
    expect(parseMeetingTime(undefined)).toBeNull();
  });
});

describe("signature", () => {
  const body = JSON.stringify(created);
  it("accepts NeetoCal's sha256= HMAC of the raw body", () => {
    expect(verifySignature(body, signBody(body, "s3cret"), "s3cret")).toBe(true);
  });
  it("refuses a missing, wrong or tampered signature", () => {
    expect(verifySignature(body, null, "s3cret")).toBe(false);
    expect(verifySignature(body, signBody(body, "other"), "s3cret")).toBe(false);
    expect(verifySignature(body + " ", signBody(body, "s3cret"), "s3cret")).toBe(false);
    expect(verifySignature(body, "sha256=abc", "s3cret")).toBe(false);
    expect(verifySignature(body, signBody(body, ""), "")).toBe(false);
  });
});

describe("parseBookingPage", () => {
  const ws = "pitch-labs-network";
  it("takes a booking page link from our workspace, or just its slug", () => {
    expect(parseBookingPage("https://pitch-labs-network.neetocal.com/Meet-Jo", ws)).toEqual({
      slug: "meet-jo",
    });
    expect(parseBookingPage("meet-jo", ws)).toEqual({ slug: "meet-jo" });
    expect(parseBookingPage("  ", ws)).toEqual({ slug: null });
  });
  it("refuses other workspaces, other sites and non-page links", () => {
    expect(parseBookingPage("https://other.neetocal.com/meet-jo", ws)).toHaveProperty("error");
    expect(parseBookingPage("https://calendly.com/meet-jo", ws)).toHaveProperty("error");
    expect(parseBookingPage("http://pitch-labs-network.neetocal.com/meet-jo", ws)).toHaveProperty(
      "error"
    );
    expect(
      parseBookingPage("https://pitch-labs-network.neetocal.com/admin/bookings", ws)
    ).toHaveProperty("error");
    expect(parseBookingPage("meet-jo", null)).toHaveProperty("error");
  });
});

describe("bookingPageUrl", () => {
  it("prefills the founder and the request ID", () => {
    const u = new URL(
      bookingPageUrl("pitch-labs-network", "meet-jo", {
        name: "Ada Founder",
        email: "ada+x@example.com",
        requestId: "req_123",
      })
    );
    expect(u.origin + u.pathname).toBe("https://pitch-labs-network.neetocal.com/meet-jo");
    expect(u.searchParams.get("name")).toBe("Ada Founder");
    expect(u.searchParams.get("email")).toBe("ada+x@example.com");
    expect(u.searchParams.get(REQUEST_ID_FIELD)).toBe("req_123");
  });
});

describe("bookingPageSlug", () => {
  it("makes a NeetoCal link from the advisor's name", () => {
    expect(bookingPageSlug("Jane Doe")).toBe("meeting-with-jane-doe");
    expect(bookingPageSlug("  José  Núñez-Ortiz ")).toBe("meeting-with-jose-nunez-ortiz");
    expect(bookingPageSlug("Dr. A.B. O'Neil")).toBe("meeting-with-dr-a-b-o-neil");
    expect(bookingPageSlug("李")).toBe("meeting-with-advisor");
    expect(bookingPageSlug("x".repeat(80))).toBe(`meeting-with-${"x".repeat(60)}`);
  });
});
