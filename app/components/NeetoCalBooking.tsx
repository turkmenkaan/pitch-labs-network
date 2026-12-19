import { AutoRefresh } from "./AutoRefresh";

// The advisor's NeetoCal booking page, inside the founder's meeting card. The
// page carries the founder's name, email and the request ID (a hidden
// question), and NeetoCal's webhook records the booking (lib/neetocal-sync.ts).
// While it's open the card checks back every few seconds, so the booking shows
// up here without a reload.
export function NeetoCalBooking({ url, advisorName }: { url: string; advisorName: string }) {
  return (
    <div className="neeto-booking">
      <AutoRefresh intervalMs={5_000} />
      <iframe
        src={url}
        title={`Book a time with ${advisorName}`}
        className="neeto-embed"
        loading="lazy"
      />
      <p className="stage-prompt muted">
        Times are from {advisorName}&apos;s calendar. Once you book, the
        confirmation and call link show up here.{" "}
        <a href={url} target="_blank" rel="noopener noreferrer">
          Open the booking page in a new tab
        </a>
      </p>
    </div>
  );
}
