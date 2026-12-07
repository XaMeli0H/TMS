import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { ARMED_DIR, BLOCK_PRELOAD, BLOCKED_LOG } from "./e2e/support/blocked";

// End-to-end checks against the production build (E2E_PORT, 3200 by default) and the local
// `tms` stack. `npm run e2e` resets and seeds the database first (package.json),
// so a run never depends on a previous run's leftovers; the tests also create
// what they change under unique names, so `npx playwright test` on an already
// seeded database passes too.
//
// E2E_PORT (default 3200) is the app's port: the web server is built and
// started on it with NEXT_PUBLIC_SITE_URL to match, and baseURL follows, so
// another worktree with its own stack can run the suite on its own port.
// A server already listening there is an error, not something to test: the
// suite only ever tests a server it started itself, with the outbound block
// armed (below; there is no "reuse a running server" switch). One worker: the
// scenarios share the seeded rooms and the sign-in limiter's bucket, and the
// machine is often busy.
const port = Number(process.env.E2E_PORT || 3200);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`E2E_PORT must be a port number, not ${process.env.E2E_PORT}`);
const baseURL = `http://localhost:${port}`;

// The app under test talks to exactly the stack scripts/check-stack.ts vetted:
// the same values (process env first, else .env.local) go into the web
// server's environment, which beats every env file Next reads
// (.env.production.local included).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const stackEnv = Object.fromEntries(
  (["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const).map((k) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} is not set (locally: npm run env:local)`);
    return [k, v];
  }),
);

// Nothing the app under test does may leave this machine (Samsara, a
// geocoder, anything): the server runs with a preload that refuses every
// fetch to a host other than 127.0.0.1 / localhost like a network failure and
// counts the refusals in BLOCKED_LOG (e2e/support/block-external.mjs). It
// applies to the build and the server alike; a test that makes the app try a
// provider asserts the refusal was counted, so removing the block fails it.
// A second preload copies the server's stderr to SERVER_LOG
// (e2e/support/server-log.mjs): a page that fails on the server shows only
// "Something went wrong" in the browser, and the server's error line is what
// says why.
const SERVER_LOG = resolve(__dirname, "test-results", "server.log");
const SERVER_LOG_PRELOAD = pathToFileURL(resolve(__dirname, "e2e", "support", "server-log.mjs")).href;
const nodeOptions = [process.env.NODE_OPTIONS, `--import=${BLOCK_PRELOAD}`, `--import=${SERVER_LOG_PRELOAD}`].filter(Boolean).join(" ");

// The block proves itself before any test runs (e2e/support/global-setup.ts):
// the preload writes a marker named after this nonce, which is made fresh for
// every run in the runner's own process (never taken from outside; workers
// inherit it) and handed only to the server this run starts.
if (!process.env.TEST_WORKER_INDEX) process.env.E2E_RUN_NONCE = randomUUID();

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  globalSetup: "./e2e/support/global-setup.ts",
  // Most scenarios take a few seconds; the invite-link ones mark themselves slow.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: "retain-on-failure",
  },
  // "desktop": every scenario as before (Desktop Chrome), except the phone folder. "phone": the phone
  // version (docs/mobile.md), e2e/phone/ only, on an iPhone 15 Pro (393×852, touch). Both run in one
  // `playwright test`; `--project desktop` or `--project phone` runs one of them.
  projects: [
    { name: "desktop", testIgnore: "phone/**", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", testMatch: "phone/**/*.spec.ts", use: { ...devices["iPhone 15 Pro"], browserName: "chromium" } },
  ],
  webServer: {
    command: `npm run build && npx next start -p ${port}`,
    url: `${baseURL}/login`,
    // Inlined by the build: invite links must point at this server, and the app at the checked stack.
    // NEXT_TELEMETRY_DISABLED: the build and the server send Next's telemetry nowhere (the block would refuse it anyway).
    env: {
      ...stackEnv,
      NEXT_PUBLIC_SITE_URL: baseURL,
      NODE_OPTIONS: nodeOptions,
      E2E_BLOCKED_LOG: BLOCKED_LOG,
      E2E_SERVER_LOG: SERVER_LOG,
      E2E_RUN_NONCE: process.env.E2E_RUN_NONCE!,
      E2E_ARMED_DIR: ARMED_DIR,
      NEXT_TELEMETRY_DISABLED: "1",
      // Email is not set up here and the seed has two rooms: the room admins' invite tests read the link
      // on screen, which only this explicit override allows (src/lib/team/invitation-policy.ts linksNeedEmail).
      INVITE_LINKS_WITHOUT_EMAIL: "allow",
      // The e2e server never uses Apple Maps, even when .env.local has the keys: an empty value beats the env files
      // Next reads. The Live map tests expect MapLibre with refused tiles and its schematic.
      APPLE_MAPS_TEAM_ID: "",
      APPLE_MAPS_KEY_ID: "",
      APPLE_MAPS_PRIVATE_KEY: "",
    },
    reuseExistingServer: false,
    // A cold production build on a loaded machine.
    timeout: 900_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
