import { prisma } from "@/lib/db";
import { getCurrentAdvisor } from "@/lib/session";
import { getAvailability } from "@/lib/availability";
import { fmtDate, fmtMeetingTime } from "@/lib/format";
import { toEasternInput } from "@/lib/time";
import { currentMonth, formatMonth } from "@/lib/types";
import { redirect } from "next/navigation";
import { getRoles } from "@/lib/session";
import { canCancelMeeting, getMeetingStage, type MeetingStage } from "@/lib/meeting";
import { canEditMeetingLink, visibleMeetingUrl } from "@/lib/meetingUrl";
import { AutoRefresh } from "../components/AutoRefresh";
import { TopBar } from "../components/TopBar";
import { AvailabilityForm } from "../components/AvailabilityForm";
import { RequestCard, type PendingRequest } from "../components/RequestCard";
import { openProposal } from "@/lib/slots";
import { adminBookingUrl, bookingPageLink, neetoWorkspace } from "@/lib/neetocal";
import { MeetingCard, type MeetingView } from "../components/MeetingCard";

export const dynamic = "force-dynamic";

// Float the meetings that need the advisor's attention to the top.
const STAGE_ORDER: Record<MeetingStage, number> = {
  AWAITING_OUTCOME: 0,
  NEEDS_FEEDBACK: 1,
  PICK_A_TIME: 2,
  NEEDS_SCHEDULE: 2,
  TIME_PROPOSED: 3,
  UPCOMING: 3,
  COMPLETED_MET: 4,
  DID_NOT_MEET: 5,
};

export default async function AdvisorDashboard() {
  // Route people who aren't advisors to their own workspace.
  const roles = await getRoles();
  if (!roles.includes("advisor")) {
    redirect(roles.includes("admin") ? "/admin" : "/founder");
  }

  const { current } = await getCurrentAdvisor();
  const month = currentMonth();

  const [availability, requests] = await Promise.all([
    getAvailability(current.id, month),
    prisma.meetingRequest.findMany({
      where: { advisorId: current.id, month },
      include: { founder: true, notifications: true, slots: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const pending = requests.filter((r) => r.status === "PENDING");
  const accepted = requests.filter((r) => r.status === "ACCEPTED");
  const rejected = requests.filter((r) => r.status === "REJECTED");
  const cancelled = requests.filter((r) => r.status === "CANCELLED");

  const toCard = (r: (typeof requests)[number]): PendingRequest => ({
    id: r.id,
    topic: r.topic,
    message: r.message,
    estimatedHours: r.estimatedHours,
    createdAt: fmtDate(r.createdAt),
    founderId: r.founderId,
    founderName: r.founder.name,
    founderCompany: r.founder.company,
  });

  const workspace = neetoWorkspace();

  const toMeeting = (r: (typeof requests)[number]): MeetingView => {
    const proposal = openProposal(r.slots);
    const stage = getMeetingStage({ ...r, proposedBy: proposal?.by ?? null })!;
    return {
      id: r.id,
      topic: r.topic,
      founderId: r.founderId,
      founderName: r.founder.name,
      founderCompany: r.founder.company,
      estimatedHours: r.estimatedHours,
      stage,
      scheduledAtInput: r.scheduledAt ? toEasternInput(r.scheduledAt) : null,
      scheduledAtLabel: r.scheduledAt ? fmtMeetingTime(r.scheduledAt, { weekday: true }) : null,
      advisorRating: r.advisorRating,
      advisorFeedback: r.advisorFeedback,
      hasConflict: r.notifications.some(
        (n) => n.type === "MEETING_CONFLICT" && !n.resolved
      ),
      canCancel: canCancelMeeting(r),
      link: {
        url: visibleMeetingUrl(r),
        setBy: r.meetingUrlSetBy === "advisor" || r.meetingUrlSetBy === "founder" ? r.meetingUrlSetBy : null,
        canEdit: canEditMeetingLink(r, "advisor"),
      },
      neeto: {
        founderCanBook:
          !!workspace && !!current.neetoCalSlug && !r.neetoBookingSid && !r.scheduledAt,
        pageUrl:
          workspace && current.neetoCalSlug ? bookingPageLink(workspace, current.neetoCalSlug) : null,
        manageUrl:
          workspace && r.neetoBookingSid ? adminBookingUrl(workspace, r.neetoBookingSid) : null,
      },
      proposal: proposal && {
        by: proposal.by,
        slots: proposal.slots.map((x) => ({
          id: x.id,
          label: fmtMeetingTime(x.startsAt, { weekday: true }),
        })),
      },
    };
  };

  // Waiting for the founder to book on the advisor's NeetoCal page: nothing
  // for the advisor to do, like a proposal waiting on the founder.
  const waitingOnBooking = (m: MeetingView) =>
    m.stage === "NEEDS_SCHEDULE" && m.neeto.founderCanBook;
  const order = (m: MeetingView) =>
    waitingOnBooking(m) ? STAGE_ORDER.TIME_PROPOSED : STAGE_ORDER[m.stage];
  const meetings = accepted.map(toMeeting).sort((a, b) => order(a) - order(b));

  const pct =
    availability.totalHours > 0
      ? Math.round(
          (availability.remainingHours / availability.totalHours) * 100
        )
      : 0;

  const firstName = current.name.split(" ")[0];

  return (
    <>
      <TopBar role="advisor" active="requests" />
      <AutoRefresh />

      <main className="shell">
        <div className="page-head">
          <p className="eyebrow">{formatMonth(month)}</p>
          <h1>Good to see you, {firstName}.</h1>
          <p className="sub">
            Set how many hours you can give this month, then review the founders
            who&apos;d like your counsel. Accepting a meeting draws down your
            remaining hours.
          </p>
        </div>

        {/* Availability ------------------------------------------------- */}
        <section className="card availability">
          <div className="left">
            <p className="month-name">Monthly availability</p>
            <h2>{formatMonth(month)}</h2>
            <AvailabilityForm
              month={month}
              totalHours={availability.totalHours}
              committedHours={availability.committedHours}
            />
          </div>
          <div className="right">
            <p
              className="month-name"
              style={{ color: "rgba(244,241,234,0.7)" }}
            >
              Hours remaining
            </p>
            <div className="gauge">
              <span className="big">{availability.remainingHours}</span>
              <span className="unit">
                / {availability.totalHours || "—"} h
              </span>
            </div>
            <p className="gauge-caption">
              {availability.hasSetAvailability
                ? `${availability.committedHours}h committed to accepted meetings`
                : "You haven't set availability for this month yet."}
            </p>
            <div className="bar">
              <span style={{ transform: `scaleX(${pct / 100})` }} />
            </div>
            <div className="legend">
              <span>
                <i className="dot" style={{ background: "#f4f1ea" }} />
                Remaining
              </span>
              <span>
                <i
                  className="dot"
                  style={{ background: "rgba(244,241,234,0.3)" }}
                />
                Committed
              </span>
            </div>
          </div>
        </section>

        {/* Pending requests --------------------------------------------- */}
        <section>
          <div className="section-label">
            <h2>Meeting requests</h2>
            <span className="count">
              {pending.length} awaiting your decision
            </span>
          </div>

          {pending.length === 0 ? (
            <div className="empty">
              <strong>You&apos;re all caught up</strong>
              No pending meeting requests this month.
            </div>
          ) : (
            <div className="requests">
              {pending.map((r) => (
                <RequestCard key={r.id} request={toCard(r)} />
              ))}
            </div>
          )}
        </section>

        {/* Your meetings (accepted → lifecycle) ------------------------- */}
        {meetings.length > 0 && (
          <section style={{ marginTop: 48 }}>
            <div className="section-label">
              <h2>Your meetings</h2>
              <span className="count">
                {
                  meetings.filter(
                    (m) =>
                      ["NEEDS_SCHEDULE", "PICK_A_TIME", "AWAITING_OUTCOME", "NEEDS_FEEDBACK"].includes(
                        m.stage
                      ) && !waitingOnBooking(m)
                  ).length
                }{" "}
                need action
              </span>
            </div>
            <div className="requests">
              {meetings.map((m) => (
                <MeetingCard key={m.id} meeting={m} />
              ))}
            </div>
          </section>
        )}

        {/* Rejected ----------------------------------------------------- */}
        {rejected.length > 0 && (
          <section style={{ marginTop: 48 }}>
            <div className="section-label">
              <h2>Rejected</h2>
              <span className="count">{rejected.length}</span>
            </div>
            <div className="requests">
              {rejected.map((r) => (
                <article key={r.id} className="card mini">
                  <div className="req-top">
                    <div>
                      <h3>{r.topic}</h3>
                      <p className="founder">
                        {r.founder.name} · {r.founder.company}
                      </p>
                    </div>
                    <span className="pill pill-rejected">Rejected</span>
                  </div>
                  {r.decisionNote && (
                    <p className="decision-note">{r.decisionNote}</p>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Cancelled ---------------------------------------------------- */}
        {cancelled.length > 0 && (
          <section style={{ marginTop: 48 }}>
            <div className="section-label">
              <h2>Cancelled</h2>
              <span className="count">{cancelled.length}</span>
            </div>
            <div className="requests">
              {cancelled.map((r) => (
                <article key={r.id} className="card mini">
                  <div className="req-top">
                    <div>
                      <h3>{r.topic}</h3>
                      <p className="founder">
                        {r.founder.name} · {r.founder.company} · {r.estimatedHours}h
                      </p>
                    </div>
                    <span className="pill pill-withdrawn">Cancelled</span>
                  </div>
                  <p className="decision-note">
                    {r.cancelledBy === "founder"
                      ? `${r.founder.name} cancelled this meeting.`
                      : "You cancelled this meeting."}{" "}
                    The hours are back in your availability.
                    {r.cancelReason && <> Reason: “{r.cancelReason}”</>}
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>
    </>
  );
}
