import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getRoles, getCurrentFounder } from "@/lib/session";
import { fmtMeetingTime } from "@/lib/format";
import { currentMonth, formatMonth } from "@/lib/types";
import { getFounderUsage } from "@/lib/guardrails";
import {
  canCancelMeeting,
  founderCanLeaveFeedback,
  getFounderStage,
  needsFounderFeedback,
  type FounderStage,
} from "@/lib/meeting";
import { canEditMeetingLink, visibleMeetingUrl } from "@/lib/meetingUrl";
import { openProposal } from "@/lib/slots";
import { bookingPageUrl, clientBookingUrl, neetoWorkspace } from "@/lib/neetocal";
import { AutoRefresh } from "@/app/components/AutoRefresh";
import { TopBar } from "@/app/components/TopBar";
import { UsageMeter } from "@/app/components/UsageMeter";
import {
  FounderMeetingCard,
  type FounderMeetingView,
} from "@/app/components/FounderMeetingCard";

export const dynamic = "force-dynamic";

// A meeting still waiting for the founder's feedback sits under "Needs your
// answer", whatever its stage.
const SECTIONS: { title: string; stages: FounderStage[]; feedback?: boolean }[] = [
  { title: "Needs your answer", stages: ["NEEDS_ANSWER", "PICK_A_TIME"], feedback: true },
  { title: "Accepted & upcoming", stages: ["ACCEPTED", "TIME_PROPOSED", "UPCOMING"] },
  { title: "Waiting on the advisor", stages: ["WAITING_ADVISOR"] },
  {
    title: "Past",
    stages: ["AWAITING_ADVISOR", "UNDER_REVIEW", "RULED", "COMPLETED", "DID_NOT_MEET"],
  },
  { title: "Declined, withdrawn & cancelled", stages: ["DECLINED", "WITHDRAWN", "CANCELLED"] },
];

export default async function FounderMeetings() {
  if (!(await getRoles()).includes("founder")) redirect("/");
  const { current } = await getCurrentFounder();

  const requests = await prisma.meetingRequest.findMany({
    where: { founderId: current.id },
    include: { advisor: true, notifications: true, slots: true },
    orderBy: { createdAt: "desc" },
  });

  const workspace = neetoWorkspace();

  const meetings = requests.map((r): FounderMeetingView & { sortKey: number } => {
    const ruling = r.notifications.find(
      (n) => n.type === "MEETING_CONFLICT" && n.resolved
    );
    const proposal = openProposal(r.slots);
    const stage = getFounderStage({ ...r, proposedBy: proposal?.by ?? null });
    const canBook =
      workspace && r.advisor.neetoCalSlug && !r.neetoBookingSid &&
      (stage === "ACCEPTED" || stage === "TIME_PROPOSED" || stage === "PICK_A_TIME");
    return {
      id: r.id,
      topic: r.topic,
      advisorId: r.advisorId,
      advisorName: r.advisor.name,
      advisorTitle: r.advisor.title,
      estimatedHours: r.estimatedHours,
      month: formatMonth(r.month),
      stage,
      scheduledAtLabel: r.scheduledAt ? fmtMeetingTime(r.scheduledAt, { weekday: true }) : null,
      decisionNote: r.decisionNote,
      adminRuling:
        r.adminMet != null
          ? { met: r.adminMet, note: ruling?.resolutionNote ?? null }
          : null,
      canCancel: canCancelMeeting(r),
      feedback: {
        open: founderCanLeaveFeedback(r),
        rating: r.founderRating,
        text: r.founderFeedback,
      },
      cancelledBy: r.cancelledBy,
      cancelReason: r.cancelReason,
      link: {
        url: visibleMeetingUrl(r),
        setBy: r.meetingUrlSetBy === "advisor" || r.meetingUrlSetBy === "founder" ? r.meetingUrlSetBy : null,
        canEdit: canEditMeetingLink(r, "founder"),
      },
      proposal: proposal && {
        by: proposal.by,
        slots: proposal.slots.map((x) => ({
          id: x.id,
          label: fmtMeetingTime(x.startsAt, { weekday: true }),
        })),
      },
      neeto: {
        bookingUrl: canBook
          ? bookingPageUrl(workspace, r.advisor.neetoCalSlug!, {
              name: current.name,
              email: current.email,
              requestId: r.id,
            })
          : null,
        manageUrl:
          workspace && r.neetoBookingSid ? clientBookingUrl(workspace, r.neetoBookingSid) : null,
      },
      sortKey: r.createdAt.getTime(),
    };
  });

  const usage = await getFounderUsage(prisma, current, currentMonth());
  const firstName = current.name.split(" ")[0];

  return (
    <>
      <TopBar role="founder" active="meetings" />
      <AutoRefresh />
      <main className="shell">
        <div className="page-head">
          <p className="eyebrow">Your requests</p>
          <h1>My meetings, {firstName}.</h1>
          <p className="sub">
            Every request you&apos;ve sent, and where it stands. Once an advisor
            accepts, propose times or pick one of theirs here, then tell us how
            it went.
          </p>
        </div>

        <UsageMeter usage={usage} />

        {meetings.length === 0 ? (
          <div className="empty">
            <strong>No requests yet</strong>
            Browse the advisors and send your first meeting request.
          </div>
        ) : (
          SECTIONS.map((s) => {
            const items = meetings.filter((m) =>
              needsFounderFeedback(m.feedback) ? !!s.feedback : s.stages.includes(m.stage)
            );
            if (items.length === 0) return null;
            return (
              <section key={s.title} style={{ marginBottom: 44 }}>
                <div className="section-label">
                  <h2>{s.title}</h2>
                  <span className="count">{items.length}</span>
                </div>
                <div className="requests">
                  {items.map((m) => (
                    <FounderMeetingCard key={m.id} meeting={m} />
                  ))}
                </div>
              </section>
            );
          })
        )}
      </main>
    </>
  );
}
