import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setUpBookingPage } from "./neetocal-setup";

// A tiny stand-in for NeetoCal's API, answering like the real one did.
type Call = { method: string; path: string; body: unknown };
function fakeNeeto(opts: { members?: string[]; hosted?: string[]; taken?: string[]; connected?: boolean }) {
  const calls: Call[] = [];
  const members = new Set(opts.members ?? []);
  const taken = new Set(opts.taken ?? []);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/external/v2", "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method ?? "GET", path: path + u.search, body });
    const json = (status: number, b: unknown) =>
      new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (path === "/team-members" && init.method === "GET") {
      const email = u.searchParams.get("email");
      return json(200, { team_members: members.has(email!) ? [{ email }] : [] });
    }
    if (path === "/team-members" && init.method === "POST") {
      body.emails.forEach((e: string) => members.add(e));
      return json(201, { message: "Users added successfully" });
    }
    if (path === "/meetings" && init.method === "GET") {
      return json(200, { meetings: (opts.hosted ?? []).map((slug) => ({ slug })) });
    }
    if (path === "/meetings" && init.method === "POST") {
      if (taken.has(body.slug)) return json(422, { error: "Scheduling link has already been taken" });
      if (!opts.connected) {
        return json(422, {
          error: " The Google Meet integration is not connected to the host's account. Connect it, or choose a different spot.",
        });
      }
      return json(201, { meeting: { sid: "abc1234", slug: body.slug } });
    }
    return json(404, { error: "not found" });
  });
  return calls;
}

const jane = { name: "Jane Doe", email: "Jane@Example.com" };

beforeEach(() => {
  vi.stubEnv("NEETOCAL_WORKSPACE", "pln-test");
  vi.stubEnv("NEETOCAL_API_KEY", "key");
  vi.stubEnv("NEETOCAL_TEMPLATE_ID", "tpl-1");
  vi.stubEnv("NEETOCAL_API_URL", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("setUpBookingPage", () => {
  it("invites a newcomer, then waits for their calendar", async () => {
    const calls = fakeNeeto({});
    expect(await setUpBookingPage(jane)).toEqual({ kind: "waiting", invited: true });
    expect(calls.find((c) => c.method === "POST" && c.path === "/team-members")?.body).toEqual({
      emails: ["jane@example.com"],
      send_invitation_email: "true",
    });
  });

  it("doesn't invite twice, and creates the page from the template once connected", async () => {
    const calls = fakeNeeto({ members: ["jane@example.com"], connected: true });
    expect(await setUpBookingPage(jane)).toEqual({
      kind: "linked",
      slug: "pitch-labs-jane-doe",
      invited: false,
      reused: false,
    });
    expect(calls.some((c) => c.path === "/team-members" && c.method === "POST")).toBe(false);
    expect(calls.find((c) => c.method === "POST" && c.path === "/meetings")?.body).toEqual({
      template_id: "tpl-1",
      name: "Meeting with Jane Doe",
      slug: "pitch-labs-jane-doe",
      hosts: ["jane@example.com"],
      duration: 60,
    });
  });

  it("takes the next free link", async () => {
    fakeNeeto({
      members: ["jane@example.com"],
      connected: true,
      taken: ["pitch-labs-jane-doe", "pitch-labs-jane-doe-2"],
    });
    expect(await setUpBookingPage(jane)).toMatchObject({ kind: "linked", slug: "pitch-labs-jane-doe-3" });
  });

  it("reuses a page made for them before instead of making another", async () => {
    const calls = fakeNeeto({ members: ["jane@example.com"], connected: true, hosted: ["pitch-labs-jane-doe-2"] });
    expect(await setUpBookingPage(jane)).toEqual({
      kind: "linked",
      slug: "pitch-labs-jane-doe-2",
      invited: false,
      reused: true,
    });
    expect(calls.some((c) => c.method === "POST" && c.path === "/meetings")).toBe(false);
  });

  // Regression: NeetoCal makes every new member a default "meeting-with-<name>"
  // page (Jitsi, 30 minutes). Setup linked that instead of using the template.
  it("ignores NeetoCal's own default page and creates one from the template", async () => {
    const calls = fakeNeeto({
      members: ["jane@example.com"],
      connected: true,
      hosted: ["meeting-with-jane-doe"],
    });
    expect(await setUpBookingPage(jane)).toEqual({
      kind: "linked",
      slug: "pitch-labs-jane-doe",
      invited: false,
      reused: false,
    });
    expect(calls.find((c) => c.method === "POST" && c.path === "/meetings")?.body).toMatchObject({
      template_id: "tpl-1",
    });
  });

  it("refuses without a template, and reports NeetoCal being unreachable", async () => {
    vi.stubEnv("NEETOCAL_TEMPLATE_ID", "");
    expect(await setUpBookingPage(jane)).toMatchObject({ kind: "error" });
    vi.stubEnv("NEETOCAL_TEMPLATE_ID", "tpl-1");
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await setUpBookingPage(jane)).toEqual({
      kind: "error",
      message: "Couldn't reach NeetoCal to look up the advisor. Try again in a minute.",
    });
  });
});
