import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { loadDotEnv } from "./lib/env-guard";

// .env holds the non-production Supabase settings; .env.e2e adds the service
// role key and optional overrides. Neither is committed.
loadDotEnv(".env");
// .env's NeetoCal settings point local dev at the real workspace. Tests must
// never use them, so drop them and take NeetoCal values only from .env.e2e or
// the test defaults below.
for (const key of [
  "NEETOCAL_WORKSPACE",
  "NEETOCAL_WEBHOOK_SECRET",
  "NEETOCAL_API_KEY",
  "NEETOCAL_TEMPLATE_ID",
]) {
  delete process.env[key];
}
loadDotEnv(".env.e2e");

// Shared by every worker (they inherit it), so test users from different runs
// never collide.
process.env.E2E_RUN_ID ??= randomBytes(3).toString("hex");

// NeetoCal settings the tests sign their fake webhooks with. A local run hands
// the same values to the dev server; a staging run needs staging's values in
// .env.e2e.
process.env.NEETOCAL_WORKSPACE ??= "pln-e2e";
process.env.NEETOCAL_WEBHOOK_SECRET ??= "e2e-neetocal-webhook-secret";
// The server's NeetoCal API calls go to a stand-in the setup tests run
// (e2e/helpers/neetocal-api.ts), never to the real NeetoCal.
process.env.NEETOCAL_API_URL = "http://127.0.0.1:4599/api/external/v2";
process.env.NEETOCAL_TEMPLATE_ID ??= "e2e-template";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const isLocal = new URL(baseURL).hostname === "localhost";
const bypass = process.env.E2E_VERCEL_BYPASS_SECRET;

export default defineConfig({
  testDir: "e2e",
  testMatch: ["**/*.e2e.ts"],
  // Server actions talk to a remote database and the dev server compiles routes
  // on first use, so allow more than the 5s default for a page to update.
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    // Lets automated requests through Vercel Deployment Protection on staging.
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass } : {},
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  // Local runs start (or reuse) the dev server; staging runs hit the deployed URL.
  webServer: isLocal
    ? {
        command: "npm run dev",
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
        // Like Vercel, the server runs in UTC. Meeting times must be right
        // whatever the zone of the server or the browser.
        env: {
          TZ: "UTC",
          // Tests must never message real people, whatever .env says.
          NOTIFY_MODE: "log",
          SLACK_BOT_TOKEN: "",
          // Fake bookings must never touch the real NeetoCal: its API calls
          // go to the stand-in, with a made-up key.
          NEETOCAL_WORKSPACE: process.env.NEETOCAL_WORKSPACE,
          NEETOCAL_WEBHOOK_SECRET: process.env.NEETOCAL_WEBHOOK_SECRET,
          NEETOCAL_API_KEY: "e2e-neetocal-key",
          NEETOCAL_API_URL: process.env.NEETOCAL_API_URL,
          NEETOCAL_TEMPLATE_ID: process.env.NEETOCAL_TEMPLATE_ID,
        },
      }
    : undefined,
});
