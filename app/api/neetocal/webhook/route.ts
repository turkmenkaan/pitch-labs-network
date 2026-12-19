import { NextResponse } from "next/server";
import { parseWebhook, SIGNATURE_HEADER, verifySignature } from "@/lib/neetocal";
import { applyBookingEvent } from "@/lib/neetocal-sync";

// NeetoCal calls this when a booking is made, rescheduled or cancelled (set up
// in NeetoCal > Admin panel > Webhooks, with NEETOCAL_WEBHOOK_SECRET as the
// secret). Only signed calls are read. Anything we choose to ignore still gets
// a 200, so NeetoCal doesn't keep retrying it.
export async function POST(request: Request) {
  const secret = process.env.NEETOCAL_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "NeetoCal is not configured" }, { status: 503 });
  }

  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get(SIGNATURE_HEADER), secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const event = parseWebhook(body);
  const { outcome } = await applyBookingEvent(event);
  const sid = "sid" in event ? event.sid : "-";
  console.info(`[neetocal] ${event.kind} ${sid}: ${outcome}`);
  return NextResponse.json({ ok: true, outcome });
}
