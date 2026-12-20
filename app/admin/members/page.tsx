import Link from "next/link";
import { prisma } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { bookingPageLink, neetoWorkspace } from "@/lib/neetocal";
import { neetoSetupReady } from "@/lib/neetocal-setup";
import { isAdvisorProfileComplete, isFounderProfileComplete } from "@/lib/profile";
import { EditPopover } from "../_components/EditPopover";
import { ViewAsButton } from "../_components/ViewAsButton";
import {
  ActiveToggle,
  AddMemberForm,
  EditMemberForm,
  SetUpNeetoCalForm,
} from "../_components/forms";

type SP = Promise<{ [k: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function MembersPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const type = one(sp.type) === "founder" ? "founder" : "advisor";
  const q = one(sp.q).trim();
  const show = ["active", "deactivated"].includes(one(sp.show)) ? one(sp.show) : "all";

  const status =
    show === "active"
      ? { deactivatedAt: null }
      : show === "deactivated"
        ? { deactivatedAt: { not: null } }
        : {};
  const search = q
    ? { OR: [
        { name: { contains: q, mode: "insensitive" as const } },
        { email: { contains: q, mode: "insensitive" as const } },
      ] }
    : {};

  const workspace = neetoWorkspace();
  const canSetUp = type === "advisor" && !!workspace && neetoSetupReady();
  const rows =
    type === "advisor"
      ? (
          await prisma.advisor.findMany({
            where: { ...status, ...search },
            orderBy: { name: "asc" },
            include: { _count: { select: { requests: true } } },
          })
        ).map((a) => ({
          id: a.id,
          name: a.name,
          email: a.email,
          detail: a.title || "—",
          profileDone: isAdvisorProfileComplete(a),
          deactivatedAt: a.deactivatedAt,
          createdAt: a.createdAt,
          meetings: a._count.requests,
          monthlyHoursLimit: null as number | null,
          advisorCallLimit: null as number | null,
          // Without a workspace the field is hidden, so edits leave it alone.
          neetoCalPage: workspace
            ? a.neetoCalSlug ? bookingPageLink(workspace, a.neetoCalSlug) : null
            : undefined,
        }))
      : (
          await prisma.founder.findMany({
            where: { ...status, ...search },
            orderBy: { name: "asc" },
            include: { _count: { select: { requests: true } } },
          })
        ).map((f) => ({
          id: f.id,
          name: f.name,
          email: f.email,
          detail: f.company || "—",
          profileDone: isFounderProfileComplete(f),
          deactivatedAt: f.deactivatedAt,
          createdAt: f.createdAt,
          meetings: f._count.requests,
          monthlyHoursLimit: f.monthlyHoursLimit,
          advisorCallLimit: f.advisorCallLimit,
          neetoCalPage: undefined as string | null | undefined,
        }));

  // Roles the same email also holds, shown beside the name.
  const emails = rows.map((r) => r.email);
  const [admins, advisors, founders] = await Promise.all([
    prisma.admin.findMany({ where: { email: { in: emails } }, select: { email: true } }),
    type === "advisor"
      ? []
      : prisma.advisor.findMany({ where: { email: { in: emails } }, select: { email: true } }),
    type === "founder"
      ? []
      : prisma.founder.findMany({ where: { email: { in: emails } }, select: { email: true } }),
  ]);
  const alsoBy = new Map<string, string[]>();
  const note = (list: { email: string }[], role: string) =>
    list.forEach((r) => alsoBy.set(r.email, [...(alsoBy.get(r.email) ?? []), role]));
  note(admins, "admin");
  note(advisors, "advisor");
  note(founders, "founder");

  // All-time rating each member received: founders rate advisors, advisors
  // rate founders. Shown with a count and a link to the meetings in Activity.
  const ids = rows.map((r) => r.id);
  const ratingBy = new Map<string, { avg: number; count: number }>();
  if (type === "advisor") {
    const groups = await prisma.meetingRequest.groupBy({
      by: ["advisorId"],
      where: { advisorId: { in: ids }, founderRating: { not: null } },
      _avg: { founderRating: true },
      _count: { founderRating: true },
    });
    for (const g of groups)
      ratingBy.set(g.advisorId, { avg: g._avg.founderRating ?? 0, count: g._count.founderRating });
  } else {
    const groups = await prisma.meetingRequest.groupBy({
      by: ["founderId"],
      where: { founderId: { in: ids }, advisorRating: { not: null } },
      _avg: { advisorRating: true },
      _count: { advisorRating: true },
    });
    for (const g of groups)
      ratingBy.set(g.founderId, { avg: g._avg.advisorRating ?? 0, count: g._count.advisorRating });
  }

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ type, ...(q && { q }), show, ...patch });
    return `/admin/members?${p}`;
  };

  return (
    <>
      <div className="adm-head">
        <p className="adm-eyebrow">Registry</p>
        <h1>Members</h1>
        <p className="adm-sub">
          Add people by their Slack email — that&apos;s the allowlist. Members with
          meeting history can&apos;t be deleted; one email can hold several roles,
          so add the same address under each; deactivate them to block login and
          hide them from the directory.
        </p>
      </div>

      <div className="adm-toolbar">
        <div className="adm-tabs" role="tablist">
          <Link href={href({ type: "advisor" })} className={type === "advisor" ? "on" : ""}>Advisors</Link>
          <Link href={href({ type: "founder" })} className={type === "founder" ? "on" : ""}>Founders</Link>
        </div>
        <form className="adm-filter" action="/admin/members">
          <input type="hidden" name="type" value={type} />
          <input name="q" defaultValue={q} placeholder="Search name or email" aria-label="Search" />
          <select name="show" defaultValue={show} aria-label="Status">
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="deactivated">Deactivated</option>
          </select>
          <button className="btn btn-ghost btn-sm">Filter</button>
        </form>
      </div>

      <table className="ledger">
        <thead>
          <tr>
            <th>Name</th>
            <th>{type === "advisor" ? "Title" : "Company"}</th>
            <th>Status</th>
            <th className="num">Requests</th>
            <th className="num" title={type === "advisor" ? "Average rating from founders, all time" : "Average rating from advisors, all time"}>
              Rating
            </th>
            <th>Added</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={7} className="adm-empty-cell">No {type}s match.</td></tr>
          )}
          {rows.map((m) => (
            <tr key={m.id} className={m.deactivatedAt ? "is-off" : ""}>
              <td>
                <b>{m.name}</b>
                <span className="adm-sub-line">{m.email}</span>
                {alsoBy.has(m.email) && (
                  <span className="adm-sub-line">Also {alsoBy.get(m.email)!.join(", ")}</span>
                )}
              </td>
              <td>{m.detail}</td>
              <td>
                {m.deactivatedAt ? (
                  <span className="pill pill-rejected">Deactivated</span>
                ) : m.profileDone ? (
                  <span className="pill pill-accepted">Active</span>
                ) : (
                  <span className="pill pill-pending">Profile incomplete</span>
                )}
              </td>
              <td className="num">{m.meetings}</td>
              <td className="num" data-testid="member-rating">
                {ratingBy.has(m.id) ? (
                  <>
                    {ratingBy.get(m.id)!.avg.toFixed(1)}
                    <Link
                      className="adm-sub-line"
                      href={`/admin/activity?month=all&${type}=${m.id}`}
                    >
                      {ratingBy.get(m.id)!.count} rating{ratingBy.get(m.id)!.count === 1 ? "" : "s"}
                    </Link>
                  </>
                ) : (
                  "—"
                )}
              </td>
              <td className="mono">{fmtDate(m.createdAt)}</td>
              <td className="row-actions">
                <ViewAsButton type={type} id={m.id}>{m.name}</ViewAsButton>
                <EditPopover>
                  <EditMemberForm
                    type={type}
                    id={m.id}
                    name={m.name}
                    email={m.email}
                    monthlyHoursLimit={m.monthlyHoursLimit}
                    advisorCallLimit={m.advisorCallLimit}
                    neetoCalPage={m.neetoCalPage}
                    alsoRoles={alsoBy.get(m.email)}
                  />
                  {canSetUp && (
                    <SetUpNeetoCalForm id={m.id} name={m.name} hasPage={m.neetoCalPage !== null} />
                  )}
                </EditPopover>
                <ActiveToggle type={type} id={m.id} active={!m.deactivatedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="adm-add">
        <h2>Add {type === "advisor" ? "an advisor" : "a founder"}</h2>
        <p className="adm-sub">
          They fill in the rest of their dossier on first sign-in.
          {type === "advisor" && " Advisors appear in the founder directory once their intro is complete."}
        </p>
        <AddMemberForm type={type} />
      </section>
    </>
  );
}
