"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  recordFounderOutcome,
  submitFounderFeedback,
  withdrawRequest,
  type ActionState,
} from "../actions";
import { CancelMeeting } from "./CancelMeeting";
import { TimeNegotiation, type ProposalView } from "./TimeNegotiation";
import { MeetingLink, type LinkView } from "./MeetingLink";
import { NeetoCalBooking } from "./NeetoCalBooking";
import {
  FOUNDER_STAGE_LABELS,
  needsFounderFeedback,
  type FounderStage,
} from "@/lib/meeting";

export type FounderMeetingView = {
  id: string;
  topic: string;
  advisorId: string;
  advisorName: string;
  advisorTitle: string;
  estimatedHours: number;
  month: string; // formatted
  stage: FounderStage;
  scheduledAtLabel: string | null;
  decisionNote: string | null;
  adminRuling: { met: boolean; note: string | null } | null;
  canCancel: boolean;
  cancelledBy: string | null; // "advisor" | "founder"
  cancelReason: string | null;
  proposal: ProposalView;
  link: LinkView;
  neeto: {
    // The advisor's booking page, prefilled, while the meeting still needs a time.
    bookingUrl: string | null;
    // The founder's own NeetoCal page for a booking already made.
    manageUrl: string | null;
  };
  // The founder's own rating of the advisor. `open` once they can leave it.
  feedback: { open: boolean; rating: number | null; text: string | null };
};

const STAGE_PILL: Record<FounderStage, string> = {
  WAITING_ADVISOR: "pill-pending",
  DECLINED: "pill-rejected",
  WITHDRAWN: "pill-withdrawn",
  CANCELLED: "pill-withdrawn",
  ACCEPTED: "pill-accepted",
  TIME_PROPOSED: "pill-pending",
  PICK_A_TIME: "pill-pending",
  UPCOMING: "pill-upcoming",
  NEEDS_ANSWER: "pill-pending",
  AWAITING_ADVISOR: "pill-pending",
  UNDER_REVIEW: "pill-rejected",
  RULED: "pill-accepted",
  COMPLETED: "pill-accepted",
  DID_NOT_MEET: "pill-rejected",
};

function AnswerForm({ m, compact }: { m: FounderMeetingView; compact?: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    recordFounderOutcome,
    null
  );
  return (
    <form action={action} className={compact ? "" : "stage-form"}>
      {!compact && (
        <p className="stage-prompt">
          Did your meeting with <b>{m.advisorName}</b> take place?
        </p>
      )}
      <input type="hidden" name="requestId" value={m.id} />
      <div className="stage-row">
        <button className="btn btn-accept" name="met" value="yes" disabled={pending}>
          Yes, we met
        </button>
        <button className="btn btn-reject" name="met" value="no" disabled={pending}>
          No, it didn&apos;t happen
        </button>
      </div>
      {state?.error && <p className="stage-error">{state.error}</p>}
    </form>
  );
}

function FeedbackForm({ m }: { m: FounderMeetingView }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    submitFounderFeedback,
    null
  );
  const [rating, setRating] = useState(0);
  return (
    <form action={action} className="stage-form">
      <p className="stage-prompt">
        How was your meeting with <b>{m.advisorName}</b>? Only the Pitch Labs
        team sees your rating.
      </p>
      <input type="hidden" name="requestId" value={m.id} />
      <input type="hidden" name="rating" value={rating} />
      <div className="stars" role="radiogroup" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            type="button"
            key={n}
            className={`star ${n <= rating ? "on" : ""}`}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            aria-pressed={n <= rating}
            onClick={() => setRating(n)}
          >
            ★
          </button>
        ))}
      </div>
      <textarea
        name="feedback"
        className="feedback-input"
        placeholder="Was the advice useful? Anything the network should know?"
        rows={3}
      />
      {state?.error && <p className="stage-error">{state.error}</p>}
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Submit feedback"}
      </button>
    </form>
  );
}

function FeedbackReadout({ m }: { m: FounderMeetingView }) {
  const rating = m.feedback.rating ?? 0;
  return (
    <div className="stage-form">
      <p className="stage-prompt muted">Your feedback</p>
      <div className="rating-readout" aria-label={`Rated ${rating} of 5`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={`star ${n <= rating ? "on" : ""}`}>
            ★
          </span>
        ))}
      </div>
      <p className="decision-note">{m.feedback.text}</p>
    </div>
  );
}

function WithdrawForm({ m }: { m: FounderMeetingView }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    withdrawRequest,
    null
  );
  return (
    <form action={action} className="stage-form">
      <input type="hidden" name="requestId" value={m.id} />
      <button className="btn btn-reject" disabled={pending}>
        {pending ? "Withdrawing…" : "Withdraw request"}
      </button>
      {state?.error && <p className="stage-error">{state.error}</p>}
    </form>
  );
}

export function FounderMeetingCard({ meeting: m }: { meeting: FounderMeetingView }) {
  return (
    <article className="card req meeting">
      <div className="req-top">
        <div>
          <h3>{m.topic}</h3>
          <p className="founder">
            <Link href={`/founder/advisors/${m.advisorId}`}>
              <strong>{m.advisorName}</strong>
            </Link>{" "}
            · {m.advisorTitle} · {m.estimatedHours}h · {m.month}
          </p>
        </div>
        <span className={`pill ${STAGE_PILL[m.stage]}`}>
          {FOUNDER_STAGE_LABELS[m.stage]}
        </span>
      </div>

      {(m.stage === "ACCEPTED" ||
        m.stage === "TIME_PROPOSED" ||
        m.stage === "PICK_A_TIME" ||
        m.stage === "UPCOMING" ||
        m.stage === "NEEDS_ANSWER") && (
        <MeetingLink
          requestId={m.id}
          side="founder"
          otherName={m.advisorName}
          link={m.link}
        />
      )}

      {m.stage === "WAITING_ADVISOR" && (
        <>
          <p className="stage-prompt muted" style={{ marginTop: 12 }}>
            Waiting on {m.advisorName} to accept or decline.
          </p>
          <WithdrawForm m={m} />
        </>
      )}

      {m.stage === "DECLINED" && (
        <p className="decision-note">
          {m.decisionNote ?? `${m.advisorName} declined this request.`}
        </p>
      )}

      {m.stage === "WITHDRAWN" && (
        <p className="stage-prompt muted" style={{ marginTop: 12 }}>
          You withdrew this request.
        </p>
      )}

      {m.stage === "CANCELLED" && (
        <p className="stage-prompt muted" style={{ marginTop: 12 }}>
          {m.cancelledBy === "advisor"
            ? `${m.advisorName} cancelled this meeting.`
            : "You cancelled this meeting."}{" "}
          The {m.estimatedHours}h are back in your monthly quota.
          {m.cancelReason && <> Reason: “{m.cancelReason}”</>}
        </p>
      )}

      {(m.stage === "ACCEPTED" ||
        m.stage === "TIME_PROPOSED" ||
        m.stage === "PICK_A_TIME") && (
        <div className="stage-form">
          <p className="stage-prompt">
            {m.neeto.bookingUrl && !m.proposal
              ? <>Accepted. Book a time on {m.advisorName}&apos;s calendar.</>
              : <>Accepted. Agree a time with {m.advisorName} here.</>}
            {m.decisionNote && <> They said: “{m.decisionNote}”</>}
          </p>
          {m.neeto.bookingUrl && !m.proposal ? (
            <>
              <NeetoCalBooking url={m.neeto.bookingUrl} advisorName={m.advisorName} />
              <details className="reschedule">
                <summary>None of these times work? Propose your own</summary>
                <TimeNegotiation
                  requestId={m.id}
                  side="founder"
                  otherName={m.advisorName}
                  proposal={null}
                />
              </details>
            </>
          ) : (
            <>
              <TimeNegotiation
                requestId={m.id}
                side="founder"
                otherName={m.advisorName}
                proposal={m.proposal}
              />
              {m.neeto.bookingUrl && (
                <details className="reschedule">
                  <summary>Or book on {m.advisorName}&apos;s calendar</summary>
                  <NeetoCalBooking url={m.neeto.bookingUrl} advisorName={m.advisorName} />
                </details>
              )}
            </>
          )}
          <details className="reschedule">
            <summary>Already met?</summary>
            <AnswerForm m={m} compact />
          </details>
        </div>
      )}

      {m.stage === "UPCOMING" && (
        <div className="stage-form">
          <p className="stage-prompt">
            Confirmed for <b>{m.scheduledAtLabel}</b>. We&apos;ll ask how it went
            once that time has passed.
          </p>
          {m.canCancel && m.neeto.manageUrl ? (
            <p className="stage-prompt muted">
              Booked through NeetoCal.{" "}
              <a href={m.neeto.manageUrl} target="_blank" rel="noopener noreferrer">
                Reschedule on NeetoCal
              </a>
            </p>
          ) : m.canCancel &&
            (m.proposal ? (
              <TimeNegotiation
                requestId={m.id}
                side="founder"
                otherName={m.advisorName}
                proposal={m.proposal}
              />
            ) : (
              <details className="reschedule">
                <summary>Propose a new time</summary>
                <TimeNegotiation
                  requestId={m.id}
                  side="founder"
                  otherName={m.advisorName}
                  proposal={null}
                />
              </details>
            ))}
        </div>
      )}

      {m.canCancel && (
        <div className="stage-form">
          <CancelMeeting
            requestId={m.id}
            side="founder"
            otherName={m.advisorName}
            hours={m.estimatedHours}
          />
        </div>
      )}

      {m.stage === "NEEDS_ANSWER" && <AnswerForm m={m} />}

      {m.stage === "AWAITING_ADVISOR" && (
        <p className="stage-prompt muted" style={{ marginTop: 12 }}>
          Thanks. Waiting for {m.advisorName} to confirm their side.
        </p>
      )}

      {m.stage === "UNDER_REVIEW" && (
        <p className="conflict-flag">
          You and {m.advisorName} gave different answers. An admin will review
          and the outcome will show here.
        </p>
      )}

      {m.stage === "RULED" && m.adminRuling && (
        <p className="stage-prompt stage-form">
          An admin ruled that this meeting{" "}
          <b>{m.adminRuling.met ? "took place" : "did not take place"}</b>.
          {m.adminRuling.note && <> Note: “{m.adminRuling.note}”</>}
        </p>
      )}

      {m.stage === "COMPLETED" && (
        <p className="stage-prompt muted" style={{ marginTop: 12 }}>
          You both confirmed this meeting took place.
        </p>
      )}

      {m.stage === "DID_NOT_MEET" && (
        <p className="stage-prompt muted" style={{ marginTop: 12 }}>
          You both confirmed this meeting didn&apos;t take place.
        </p>
      )}

      {needsFounderFeedback(m.feedback) && <FeedbackForm m={m} />}
      {m.feedback.text != null && <FeedbackReadout m={m} />}
    </article>
  );
}
