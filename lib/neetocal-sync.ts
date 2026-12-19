// What a NeetoCal webhook does to a meeting. Every write is conditional, so a
// webhook that arrives twice, late, or after the app already changed the
// meeting does nothing. NeetoCal is told "200" for anything we chose to ignore,
// so it doesn't retry.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fmtMeetingTime } from "@/lib/format";
import { notify } from "@/lib/notify";
import {
  meetingCancelledMessage,
  timeConfirmedMessage,
  timeSetMessage,
} from "@/lib/notify/messages";
import { parseMeetingUrl, visibleMeetingUrl } from "@/lib/meetingUrl";
import { cancelBooking, type BookingEvent } from "@/lib/neetocal";

export type SyncResult = { outcome: string };

const NOT_OPEN = "This meeting is no longer open for booking on Pitch Labs Network.";
const ALREADY_BOOKED = "This meeting already has a time booked on Pitch Labs Network.";
const DEFAULT_CANCEL_REASON = "Cancelled in NeetoCal.";

// Still ahead of any outcome: the only state a booking may change.
const open = {
  status: "ACCEPTED",
  advisorMet: null,
  founderMet: null,
  adminMet: null,
} as const;

function revalidateMeetings() {
  revalidatePath("/advisor");
  revalidatePath("/founder");
  revalidatePath("/founder/meetings");
}

// NeetoCal makes the call link (Google Meet, Zoom …). Keep it only if it passes
// the same checks as a link someone pastes.
function linkFrom(roomUrl: string | null) {
  if (!roomUrl) return null;
  const parsed = parseMeetingUrl(roomUrl);
  return "url" in parsed ? parsed.url : null;
}

async function loadMeeting(where: Prisma.MeetingRequestWhereUniqueInput) {
  return prisma.meetingRequest.findUnique({
    where,
    include: { advisor: true, founder: true },
  });
}

export async function applyBookingEvent(e: BookingEvent): Promise<SyncResult> {
  switch (e.kind) {
    case "booked":
      return booked(e);
    case "rescheduled":
      return rescheduled(e);
    case "cancelled":
      return cancelled(e);
    default:
      return { outcome: `ignored: ${e.reason}` };
  }
}

type Booked = Extract<BookingEvent, { kind: "booked" | "rescheduled" }>;

async function booked(e: Booked): Promise<SyncResult> {
  // Booked straight on the advisor's page, not through the app: not ours.
  if (!e.requestId) return { outcome: "ignored: no request id" };

  const m = await loadMeeting({ id: e.requestId });
  // Only a booking on this meeting's own advisor's page counts. Anything else
  // (a made-up ID, someone else's page) is left alone.
  if (!m || !m.advisor.neetoCalSlug || m.advisor.neetoCalSlug !== e.slug) {
    return { outcome: "ignored: not a booking for this meeting" };
  }
  // A repeat of a booking we already have.
  if (m.neetoBookingSid === e.sid) return rescheduled({ ...e, kind: "rescheduled" });

  // The meeting moved on, or already has a booking: free the advisor's
  // calendar again rather than leave a meeting nobody expects.
  if (m.neetoBookingSid) {
    await cancelBooking(e.sid, ALREADY_BOOKED);
    return { outcome: "refused: meeting already booked" };
  }
  if (m.status !== "ACCEPTED" || m.advisorMet != null || m.founderMet != null || m.adminMet != null) {
    await cancelBooking(e.sid, NOT_OPEN);
    return { outcome: "refused: meeting not open" };
  }

  const url = linkFrom(e.roomUrl);
  const saved = await prisma.$transaction(async (tx) => {
    const updated = await tx.meetingRequest.updateMany({
      where: { id: m.id, ...open, neetoBookingSid: null },
      data: {
        scheduledAt: e.startsAt,
        neetoBookingSid: e.sid,
        ...(url
          ? { meetingUrl: url, meetingUrlSetBy: "advisor", meetingUrlSetAt: new Date() }
          : {}),
      },
    });
    if (updated.count === 0) return false;
    // Times still on the table are settled by the booking.
    await tx.meetingSlot.updateMany({
      where: { meetingRequestId: m.id, status: "OPEN" },
      data: { status: "SUPERSEDED" },
    });
    return true;
  });
  if (!saved) {
    // Changed between the read and the write (cancelled, or booked twice at once).
    await cancelBooking(e.sid, NOT_OPEN);
    return { outcome: "refused: meeting changed" };
  }

  if (!m.advisor.deactivatedAt) {
    notify([
      {
        type: "TIME_CONFIRMED",
        recipientEmail: m.advisor.email,
        dedupeKey: `neetocal-booked:${e.sid}`,
        message: timeConfirmedMessage({
          pickerName: m.founder.name,
          recipient: "advisor",
          topic: m.topic,
          time: fmtMeetingTime(e.startsAt, { weekday: true }),
          meetingUrl: url ?? visibleMeetingUrl(m),
        }),
      },
    ]);
  }
  revalidateMeetings();
  return { outcome: "booked" };
}

async function rescheduled(e: Booked): Promise<SyncResult> {
  const m = await loadMeeting({ neetoBookingSid: e.sid });
  if (!m) return { outcome: "ignored: unknown booking" };

  const url = linkFrom(e.roomUrl);
  const sameTime = m.scheduledAt?.getTime() === e.startsAt.getTime();
  const sameLink = !url || url === m.meetingUrl;
  if (sameTime && sameLink) return { outcome: "unchanged" };

  const updated = await prisma.meetingRequest.updateMany({
    where: { id: m.id, ...open, neetoBookingSid: e.sid },
    data: {
      scheduledAt: e.startsAt,
      ...(url && !sameLink
        ? { meetingUrl: url, meetingUrlSetBy: "advisor", meetingUrlSetAt: new Date() }
        : {}),
    },
  });
  if (updated.count === 0) return { outcome: "ignored: meeting closed" };

  if (!sameTime) {
    const time = fmtMeetingTime(e.startsAt, { weekday: true });
    const meetingUrl = url ?? visibleMeetingUrl(m);
    // Tell whoever didn't move it. Unknown mover: tell both.
    const toFounder = e.by !== "founder" && !m.founder.deactivatedAt;
    const toAdvisor = e.by !== "advisor" && !m.advisor.deactivatedAt;
    const key = `neetocal-time:${e.sid}:${e.startsAt.getTime()}`;
    notify([
      ...(toFounder
        ? [
            {
              type: "TIME_SET" as const,
              recipientEmail: m.founder.email,
              dedupeKey: key,
              message: timeSetMessage({
                advisorName: m.advisor.name,
                topic: m.topic,
                time,
                meetingUrl,
              }),
            },
          ]
        : []),
      ...(toAdvisor
        ? [
            {
              type: "TIME_CONFIRMED" as const,
              recipientEmail: m.advisor.email,
              dedupeKey: key,
              message: timeConfirmedMessage({
                pickerName: m.founder.name,
                recipient: "advisor",
                topic: m.topic,
                time,
                meetingUrl,
              }),
            },
          ]
        : []),
    ]);
  }
  revalidateMeetings();
  return { outcome: sameTime ? "link updated" : "rescheduled" };
}

async function cancelled(
  e: Extract<BookingEvent, { kind: "cancelled" }>
): Promise<SyncResult> {
  const m = await loadMeeting({ neetoBookingSid: e.sid });
  if (!m) return { outcome: "ignored: unknown booking" };

  const by = e.by ?? "advisor";
  const reason = (e.reason ?? DEFAULT_CANCEL_REASON).slice(0, 500);
  // Same rule as cancelling in the app: only before it happens. A cancel the
  // app started itself finds the meeting already cancelled and stops here.
  const updated = await prisma.meetingRequest.updateMany({
    where: {
      id: m.id,
      ...open,
      neetoBookingSid: e.sid,
      OR: [{ scheduledAt: null }, { scheduledAt: { gt: new Date() } }],
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelledBy: by,
      cancelReason: reason,
      meetingUrl: null,
      meetingUrlSetBy: null,
      meetingUrlSetAt: null,
    },
  });
  if (updated.count === 0) return { outcome: "ignored: meeting not cancellable" };

  const actor = by === "advisor" ? m.advisor : m.founder;
  const other = by === "advisor" ? m.founder : m.advisor;
  if (!other.deactivatedAt) {
    notify([
      {
        type: "MEETING_CANCELLED",
        recipientEmail: other.email,
        dedupeKey: `cancelled:${m.id}`,
        message: meetingCancelledMessage({
          cancelledByName: actor.name,
          cancelledBy: by,
          topic: m.topic,
          reason,
        }),
      },
    ]);
  }
  revalidateMeetings();
  return { outcome: "cancelled" };
}
