// Scanner: the service client (bypasses RLS) is imported only where the
// Global Constraints allow it. Everything else works through the user client
// so RLS stays the second layer behind the guards.
//
// Three rules: (1) only allowed files import src/lib/supabase/admin; (2) no
// file other than admin.ts re-exports createAdminClient, which would hand it
// to files outside the list; (3) SUPABASE_SERVICE_ROLE_KEY is read only in
// admin.ts and scripts/.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "scripts"];
const SELF = "src/lib/qa/admin-client-scope.test.ts";
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

/** Paths (POSIX, from the repository root) that may import the service client. */
const ALLOWED: RegExp[] = [
  /^src\/lib\/supabase\/admin\.ts$/, // the module itself
  /^src\/lib\/platform\//,
  /^src\/lib\/actions\/platform[^/]*\.ts$/,
  /^src\/lib\/actions\/team\.ts$/,
  /^src\/lib\/telematics\//,
  /^scripts\//,
];

/** Import specifiers in a source text: static, dynamic, re-export and require. */
function importSpecifiers(text: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
  for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}

const EXT = String.raw`(?:\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs))?`;

function isAdminModule(spec: string): boolean {
  return new RegExp(String.raw`(^|/)supabase/admin${EXT}$`).test(spec);
}

/** A sibling import of admin.ts from inside src/lib/supabase. */
function isSiblingAdmin(spec: string): boolean {
  return new RegExp(String.raw`^\./admin${EXT}$`).test(spec);
}

/** Re-exports that pass createAdminClient (or the whole module) on to other files. */
function reexportsAdmin(text: string): string[] {
  const res = [
    /export\s*(?:type\s*)?\{[^}]*\bcreateAdminClient\b[^}]*\}/g,
    /export\s*\*\s*(?:as\s+\w+\s*)?from\s*["'`][^"'`]*(?:supabase\/|\.\/)admin(?:\.\w+)?["'`]/g,
    /export\s+(?:const|let|var)\s+\w+\s*(?::[^=]+)?=\s*createAdminClient\b(?!\s*\()/g,
    /export\s+default\s+createAdminClient\b(?!\s*\()/g,
  ];
  return res.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

const SERVICE_KEY = /SUPABASE_SERVICE_ROLE_KEY/;
const KEY_ALLOWED: RegExp[] = [/^src\/lib\/supabase\/admin\.ts$/, /^scripts\//];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(full, out);
    } else if (CODE.test(e.name)) out.push(full.split("\\").join("/"));
  }
  return out;
}

describe("the parser itself (non-vacuity)", () => {
  it("finds every import form", () => {
    const sample = [
      'import { createAdminClient } from "@/lib/supabase/admin";',
      "const m = await import('../supabase/admin');",
      'export { createAdminClient } from "./admin";',
      'const { createAdminClient: c } = require("@/lib/supabase/admin.ts");',
      'import "@/lib/supabase/server";',
    ].join("\n");
    const found = importSpecifiers(sample);
    expect(found.filter(isAdminModule)).toEqual(["@/lib/supabase/admin", "../supabase/admin", "@/lib/supabase/admin.ts"]);
    expect(found).toContain("@/lib/supabase/server");
    expect(isAdminModule("./admin")).toBe(false); // only meaningful inside src/lib/supabase, see below
  });

  it("catches extension spellings of the module", () => {
    for (const spec of ["@/lib/supabase/admin.js", "@/lib/supabase/admin.mjs", "../../lib/supabase/admin.tsx"]) expect(isAdminModule(spec), spec).toBe(true);
    for (const spec of ["@/lib/supabase/admin-helpers", "@/lib/supabase/administration", "@/lib/supabase/server"]) expect(isAdminModule(spec), spec).toBe(false);
    expect(isSiblingAdmin("./admin.js")).toBe(true);
    expect(isSiblingAdmin("./admins")).toBe(false);
  });

  it("catches re-exports of createAdminClient", () => {
    expect(reexportsAdmin('export { createAdminClient } from "@/lib/supabase/admin";')).toHaveLength(1);
    expect(reexportsAdmin("import { createAdminClient } from '@/lib/supabase/admin';\nexport { createAdminClient as svc };")).toHaveLength(1);
    expect(reexportsAdmin('export * from "@/lib/supabase/admin.js";')).toHaveLength(1);
    expect(reexportsAdmin('export * as admin from "./admin";')).toHaveLength(1);
    expect(reexportsAdmin("export const svc = createAdminClient;")).toHaveLength(1);
    expect(reexportsAdmin("export default createAdminClient;")).toHaveLength(1);
    expect(reexportsAdmin("const db = createAdminClient();\nexport const x = 1;")).toEqual([]);
    expect(reexportsAdmin("export const rows = createAdminClient().from('x');")).toEqual([]);
  });

  it("the service key rule allows only admin.ts and scripts/", () => {
    const ok = (p: string) => KEY_ALLOWED.some((r) => r.test(p));
    expect(ok("src/lib/supabase/admin.ts")).toBe(true);
    expect(ok("scripts/seed.ts")).toBe(true);
    expect(ok("src/lib/platform/invites.ts")).toBe(false);
    expect(SERVICE_KEY.test("const k = process.env.SUPABASE_SERVICE_ROLE_KEY;")).toBe(true);
    expect(SERVICE_KEY.test('process.env["SUPABASE_SERVICE_ROLE_KEY"]')).toBe(true);
  });

  it("allow-list accepts and rejects the right paths", () => {
    const ok = (p: string) => ALLOWED.some((r) => r.test(p));
    expect(ok("src/lib/platform/invites.ts")).toBe(true);
    expect(ok("src/lib/actions/platform-rooms.ts")).toBe(true);
    expect(ok("src/lib/actions/team.ts")).toBe(true);
    expect(ok("scripts/seed.ts")).toBe(true);
    expect(ok("src/lib/actions/loads.ts")).toBe(false);
    expect(ok("src/app/(app)/platform/rooms/page.tsx")).toBe(false);
    expect(ok("src/lib/actions/team-extra.ts")).toBe(false);
  });
});

describe("createAdminClient stays in its allowed files", () => {
  it("no other file imports @/lib/supabase/admin", () => {
    const files = ROOTS.flatMap((r) => walk(r));
    expect(files.length).toBeGreaterThan(5);
    const bad: string[] = [];
    for (const f of files) {
      if (f === SELF) continue; // its samples mention the path in strings
      if (ALLOWED.some((r) => r.test(f))) continue;
      const specs = importSpecifiers(readFileSync(f, "utf8"));
      const hits = specs.filter((s) => isAdminModule(s) || (f.startsWith("src/lib/supabase/") && isSiblingAdmin(s)));
      for (const h of hits) bad.push(`${f}: ${h}`);
    }
    expect(bad, "The service client bypasses RLS. Import it only from the paths in Global Constraints.").toEqual([]);
  });

  it("no file re-exports createAdminClient, not even an allowed one", () => {
    const bad = ROOTS.flatMap((r) => walk(r))
      .filter((f) => f !== SELF && f !== "src/lib/supabase/admin.ts")
      .flatMap((f) => reexportsAdmin(readFileSync(f, "utf8")).map((m) => `${f}: ${m}`));
    expect(bad, "A re-export would hand the service client to files outside the allow-list.").toEqual([]);
  });

  it("SUPABASE_SERVICE_ROLE_KEY is read only in admin.ts and scripts/", () => {
    const bad = ROOTS.flatMap((r) => walk(r)).filter((f) => f !== SELF && !KEY_ALLOWED.some((r) => r.test(f)) && SERVICE_KEY.test(readFileSync(f, "utf8")));
    expect(bad, "Use createAdminClient() from an allowed file instead of reading the service key.").toEqual([]);
  });
});
