import { createServer, type Server } from "node:http";

// A stand-in for NeetoCal's API, at the address playwright.config.ts gives the
// dev server (NEETOCAL_API_URL). It answers like the real API did when we
// tried it: an unconnected host gets "Google Meet integration is not connected".
export type FakeCall = { method: string; path: string; body: Record<string, unknown> | null };

export type FakeNeeto = {
  calls: FakeCall[];
  connect(email: string): void;
  /** A page that already exists for this host, like the default page
   *  NeetoCal makes for every new member. */
  addPage(slug: string, email: string): void;
  failFor(email: string): void;
  close(): Promise<void>;
};

export async function startFakeNeeto(): Promise<FakeNeeto> {
  const url = new URL(process.env.NEETOCAL_API_URL!);
  const members = new Set<string>();
  const connected = new Set<string>();
  const failing = new Set<string>();
  const pages = new Map<string, string>(); // slug -> host email
  const calls: FakeCall[] = [];

  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const u = new URL(req.url!, url.origin);
      const path = u.pathname.replace(url.pathname, "");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      calls.push({ method: req.method!, path: path + u.search, body });
      const send = (status: number, b: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(b));
      };
      if (req.headers["x-api-key"] !== "e2e-neetocal-key") return send(401, { error: "Unauthorized" });

      if (path === "/team-members" && req.method === "GET") {
        const email = u.searchParams.get("email") ?? "";
        if (failing.has(email)) return send(500, { error: "Something went wrong" });
        return send(200, { team_members: members.has(email) ? [{ email, active: true }] : [] });
      }
      if (path === "/team-members" && req.method === "POST") {
        (body!.emails as string[]).forEach((e) => members.add(e));
        return send(201, { message: "Users added successfully" });
      }
      if (path === "/meetings" && req.method === "GET") {
        const host = u.searchParams.get("host_email");
        const mine = [...pages].filter(([, h]) => h === host).map(([slug]) => ({ slug }));
        return send(200, { meetings: mine });
      }
      if (path === "/meetings" && req.method === "POST") {
        const slug = String(body!.slug);
        const host = (body!.hosts as string[])[0];
        if (pages.has(slug)) return send(422, { error: "Scheduling link has already been taken" });
        if (!members.has(host)) return send(422, { error: "At least one valid host is required" });
        if (!connected.has(host)) {
          return send(422, {
            error:
              " The Google Meet integration is not connected to the host's account. Connect it, or choose a different spot.",
          });
        }
        pages.set(slug, host);
        return send(201, { meeting: { sid: "e2e" + pages.size, slug } });
      }
      if (path.startsWith("/bookings/") && req.method === "PATCH") return send(200, { booking: {} });
      send(404, { error: "Not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(Number(url.port), url.hostname, resolve));

  return {
    calls,
    connect: (email) => connected.add(email),
    addPage: (slug, email) => pages.set(slug, email),
    failFor: (email) => failing.add(email),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
