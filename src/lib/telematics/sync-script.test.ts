// @vitest-environment node
// scripts/telematics-sync.mjs (fix round 1): the target is http://localhost:3200,
// or --port 3201 / 3202; never derived from an environment variable; anything
// else is refused before any request. Every run here uses --dry-run (or is
// refused), so no request is sent anywhere.
import { spawnSync } from "node:child_process";

const SECRET = "fake-cron-secret-script-test-0001";

function run(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ["scripts/telematics-sync.mjs", ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", CRON_SECRET: SECRET, ...env } as unknown as NodeJS.ProcessEnv,
    timeout: 20_000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("scripts/telematics-sync.mjs", () => {
  it("targets localhost:3200 by default, whatever NEXT_PUBLIC_SITE_URL says, and prints the target", () => {
    const envs: Record<string, string>[] = [{}, { NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }, { NEXT_PUBLIC_SITE_URL: "https://example.test" }];
    for (const env of envs) {
      const r = run(["--dry-run"], env);
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("POST http://localhost:3200/api/telematics/sync");
      expect(r.out).not.toContain(SECRET);
    }
  });

  it("accepts --port 3200, 3201 and 3202 only", () => {
    for (const port of ["3200", "3201", "3202"]) {
      const r = run(["--dry-run", "--port", port]);
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`POST http://localhost:${port}/api/telematics/sync`);
    }
    for (const port of ["3000", "3100", "54321", "80", "3201x", "", "-1"]) {
      const r = run(["--dry-run", "--port", port]);
      expect(r.status, `${port}: ${r.out}`).toBe(1);
      expect(r.out).toMatch(/refuses/);
      expect(r.out).not.toContain(SECRET);
    }
    const missing = run(["--dry-run", "--port"]);
    expect(missing.status).toBe(1);
  });

  it("refuses to run without a secret", () => {
    const r = run(["--dry-run"], { CRON_SECRET: "  " });
    expect(r.status).toBe(1);
  });

  // Task 6 ruling 10: anything that is not a known option is refused with a usage line, never ignored.
  it.each([
    ["a positional argument", ["--dry-run", "http://localhost:3000"]],
    ["a short flag", ["--dry-run", "-p", "3000"]],
    ["a second --port", ["--dry-run", "--port", "3200", "--port", "3000"]],
    ["a second --port with the same value", ["--dry-run", "--port", "3201", "--port", "3201"]],
    ["--port without a value", ["--dry-run", "--port"]],
    ["--port followed by an option", ["--dry-run", "--port", "--watch"]],
    ["an option with a value attached", ["--dry-run", "--port=3201"]],
  ])("refuses %s with a usage line, before any request", (_what, args) => {
    const r = run(args);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toMatch(/refuses/);
    expect(r.out).toContain("usage: npm run telematics:sync -- [--port 3200|3201|3202] [--watch] [--dry-run]");
    expect(r.out).not.toContain("POST ");
    expect(r.out).not.toContain(SECRET);
  });
});
