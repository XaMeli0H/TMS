import { defineConfig, devices } from "@playwright/test";

// End-to-end checks against the production build on port 3200 and the local
// `tms` stack. `npm run e2e` resets and seeds the database first (package.json),
// so a run never depends on a previous run's leftovers; the tests also create
// what they change under unique names, so `npx playwright test` on an already
// seeded database passes too. One worker: the scenarios share the seeded rooms
// and the sign-in limiter's bucket, and the machine is often busy.
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  // Most scenarios take a few seconds; the invite-link ones mark themselves slow.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:3200",
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run build && npm run start",
    url: "http://localhost:3200/login",
    reuseExistingServer: true,
    // A cold production build on a loaded machine.
    timeout: 900_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
