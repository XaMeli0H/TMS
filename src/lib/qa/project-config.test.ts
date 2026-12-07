import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

it("pins TMS ports away from KEPwise", () => {
  const toml = readFileSync("supabase/config.toml", "utf8");
  expect(toml).toMatch(/project_id = "tms"/);
  for (const p of ["54320", "54321", "54322", "54323", "54324", "54327", "54329"]) expect(toml).not.toContain(p);
  expect(toml).toMatch(/enable_signup = false/);
});
it("runs Next on 3200", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  expect(pkg.scripts.dev).toContain("3200");
});
it("keeps the owner's screenshots out of git", () => {
  expect(readFileSync(".gitignore", "utf8")).toContain("untitled folder/");
});
it("routes every db:* script through the Supabase launcher", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const dbScripts = Object.entries(pkg.scripts).filter(([name]) => name.startsWith("db:"));
  expect(dbScripts.length).toBeGreaterThan(0);
  // db:ensure (scripts/ensure-stack.mjs) only checks Docker and then runs `npm run db:start`.
  for (const [, cmd] of dbScripts) expect(cmd).toMatch(/scripts\/(supabase|ensure-stack)\.mjs/);
});
// Final review A, Minor 2: no env file but the empty example can be committed.
it("ignores every env file except .env.example", () => {
  const ignored = (path: string) => spawnSync("git", ["check-ignore", "-q", "--no-index", path]).status === 0;
  for (const p of [".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.test", "sub/.env"]) expect(ignored(p), p).toBe(true);
  expect(ignored(".env.example")).toBe(false);
});
// Final review A-I3: the deployment notes exist, are linked from AGENTS.md, and name every variable the app reads.
it("docs/deployment.md is linked from AGENTS.md and covers every env variable and the Auth settings", () => {
  expect(readFileSync("AGENTS.md", "utf8")).toContain("docs/deployment.md");
  const doc = readFileSync("docs/deployment.md", "utf8");
  const vars = [...readFileSync(".env.example", "utf8").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
  expect(vars.length).toBeGreaterThan(3);
  for (const v of vars) expect(doc, v).toContain(`\`${v}\``);
  for (const s of ["sign up", "Anonymous", "OTP length", "OTP expiry", "request time limit", "log_statement", "pg_graphql", "CRON_SECRET", "bootstrap", "Samsara token"]) expect(doc, s).toContain(s);
});
// Vercel's per-minute cron needs a paid plan (a Hobby deploy with one is refused), so the schedule lives in the database script.
it("vercel.json carries no cron, the database script schedules the sync, and the document says how to tell it runs", () => {
  const doc = readFileSync("docs/deployment.md", "utf8");
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons?: unknown };
  expect(vercel.crons).toBeUndefined();
  const sql = readFileSync("supabase/cloud/schedule-sync.sql", "utf8");
  expect(sql).toContain("'* * * * *'");
  expect(sql).toContain("/api/telematics/sync");
  expect(sql).not.toMatch(/Bearer [A-Za-z0-9]{16,}/);
  expect(doc).toContain("supabase/cloud/schedule-sync.sql");
  expect(doc).toContain("On any other host nothing calls the route");
  expect(doc).toContain("Last sync");
  expect(doc).not.toContain("the repository ships none");
});
