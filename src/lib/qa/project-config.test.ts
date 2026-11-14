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
  for (const [, cmd] of dbScripts) expect(cmd).toContain("scripts/supabase.mjs");
});
