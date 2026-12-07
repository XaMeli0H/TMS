// Scanner: model, form and list modules stay importable from client
// components and from the seed script (run by tsx), so they reach nothing
// that is server-only.
//
// Pure modules: every src/lib/**/model.ts, form.ts and list.ts, plus the pure
// files of src/lib/masterdata. Two rules:
//   1. none of their own imports, type-only ones included, names a server-only
//      module (a file with `import "server-only"`, or next/headers, next/cache);
//   2. following value imports transitively never reaches one. Type-only
//      imports further down are erased and are not followed (Phase 0's
//      module-access.ts takes its session type that way on purpose).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import ts from "typescript";

const EXTRA_PURE = [
  "src/lib/profit/view.ts",
  "src/lib/zones/live.ts",
  "src/lib/masterdata/expiry.ts",
  "src/lib/masterdata/pg-errors.ts",
  "src/lib/masterdata/diff.ts",
  "src/lib/masterdata/types.ts",
  // Card sections per person: the client CardSections imports it.
  "src/lib/cards/sections.ts",
  // Phase 3 Task 5: the seed (tsx) runs the sync with its own service client.
  "src/lib/telematics/sync-core.ts",
  "src/lib/telematics/secret-store.ts",
  "src/lib/telematics/sync-plan.ts",
  // Phase 3 Task 6: the settings screen's client components import it.
  "src/lib/telematics/settings.ts",
  // Phase 4 Task 2: document kinds, the file check, the POD state, link rules, paths (token.ts uses node:crypto: server only).
  "src/lib/documents/kinds.ts",
  "src/lib/documents/file-check.ts",
  "src/lib/documents/pod.ts",
  "src/lib/documents/link-rules.ts",
  "src/lib/documents/paths.ts",
  "src/lib/documents/db-errors.ts",
  // Phase 4 Tasks 3–4: the upload's two checks and the card's offers (the upload form imports them).
  "src/lib/documents/upload-plan.ts",
  "src/lib/documents/card.ts",
  // Phase 4 Task 5: the driver page's client component imports the codes, the kinds and the start check.
  "src/lib/documents/driver-rules.ts",
  // Phase 6 Task 2: the Reports screen's periods, indicators, URL state and CSV (queries.ts is server only).
  "src/lib/reports/period.ts",
  "src/lib/reports/metrics.ts",
  "src/lib/reports/screen.ts",
  "src/lib/reports/csv.ts",
  // Safety (Phase 7): the expirations' states and tabs (the seed, the e2e and the columns import them; queries.ts is server only).
  "src/lib/safety/expirations.ts",
  // ── Maintenance (Phase 8): the screen's URL state, CSV, state rule and codes (client components and the seed import them; queries.ts is server only) ──
  "src/lib/maintenance/screen.ts",
  "src/lib/maintenance/csv.ts",
  "src/lib/maintenance/status-machine.ts",
  "src/lib/maintenance/db-errors.ts",
  // ── end Maintenance ──
  // ── Planner (Phase 9): the week, the span on it, the lanes and the board (the seed's checks and the e2e import them; queries.ts is server only) ──
  "src/lib/planner/week.ts",
  "src/lib/planner/span.ts",
  "src/lib/planner/lanes.ts",
  "src/lib/planner/board.ts",
  // ── end Planner ──
  // ── Payroll (Phase 10): the week, the rule of a line, the states, the screen's URL, the sheet, the CSV and the codes (queries.ts is server only).
  "src/lib/payroll/week.ts",
  "src/lib/payroll/calc.ts",
  "src/lib/payroll/status-machine.ts",
  "src/lib/payroll/screen.ts",
  "src/lib/payroll/sheet.ts",
  "src/lib/payroll/csv.ts",
  "src/lib/payroll/db-errors.ts",
  // ── end Payroll ──
  // The personal time zone: the header control, the profile select and the first sign-in form import it.
  "src/lib/shell/timezone.ts",
  // ── Imports (Phase 12): the wizard and the menu import these; workbook.ts, records.ts, service.ts and queries.ts are server only.
  "src/lib/imports/sections.ts",
  "src/lib/imports/fields.ts",
  "src/lib/imports/values.ts",
  "src/lib/imports/csv.ts",
  "src/lib/imports/table.ts",
  "src/lib/imports/match.ts",
  "src/lib/imports/undo.ts",
  "src/lib/imports/upload.ts",
  "src/lib/imports/view.ts",
  // The declared-size check of an uploaded xlsx (workbook.ts calls it before exceljs unzips anything).
  "src/lib/imports/zip-size.ts",
  // ── end Imports ──
  // Release notes: the What's new dialog (a client component) and the seed import them.
  "src/lib/releases/notes.ts",
  // ── QuickBooks file (0022): the rows, the split, the item names and the export mark (the settings form and the Accounting screen import it) ──
  "src/lib/accounting/qbo.ts",
  "src/lib/accounting/screen.ts",
  // ── end QuickBooks file ──
  // Trips (0046): the shared order and the miles split (the trip panel, a client component, imports them).
  "src/lib/trips/plan.ts",
  "src/lib/trips/types.ts",
  "src/lib/trips/view.ts",
  // The grid's column layout (0053): its client header and columns menu import it; prefs.ts is server only.
  "src/lib/grid/layout.ts",
];
/** Files of src/lib/loads that are server-only by design. */
const LOADS_SERVER_ONLY = new Set(["queries.ts", "totals.ts", "route-server.ts", "rate-con-context.ts", "comment-queries.ts"]);
const SERVER_PACKAGES = new Set(["server-only", "next/headers", "next/cache"]);

type Read = (path: string) => string | null;
type Edge = { spec: string; typeOnly: boolean };

function imports(file: string, text: string): Edge[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Edge[] = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const c = st.importClause;
      const named = c?.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements : null;
      const typeOnly = !!c && (c.isTypeOnly || (!c.name && !!named && named.length > 0 && named.every((e) => e.isTypeOnly)));
      out.push({ spec: st.moduleSpecifier.text, typeOnly });
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      out.push({ spec: st.moduleSpecifier.text, typeOnly: st.isTypeOnly });
    }
  }
  return out;
}

/** A project file for `spec` imported from `from`, or null for a package. */
function resolve(spec: string, from: string, read: Read): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) base = normalize(join(dirname(from), spec)).split("\\").join("/");
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (/\.tsx?$/.test(c) && read(c) !== null) return c;
  return null;
}

const isServerOnly = (text: string) => /^\s*import\s+["']server-only["'];?/m.test(text);

function purityViolations(entry: string, read: Read): string[] {
  const out: string[] = [];
  const text = read(entry);
  if (text === null) return [`${entry}: missing`];
  const serverTarget = (spec: string, from: string): string | null => {
    if (SERVER_PACKAGES.has(spec)) return spec;
    const r = resolve(spec, from, read);
    return r && isServerOnly(read(r)!) ? r : null;
  };
  for (const e of imports(entry, text)) {
    const s = serverTarget(e.spec, entry);
    if (s) out.push(`${entry} imports ${e.typeOnly ? "(type) " : ""}${s}`);
  }
  const seen = new Set<string>([entry]);
  const walk = (file: string, path: string[]) => {
    for (const e of imports(file, read(file)!)) {
      if (e.typeOnly) continue;
      const s = serverTarget(e.spec, file);
      if (s) {
        if (file !== entry) out.push(`${[...path, file].join(" → ")} → ${s}`);
        continue;
      }
      const r = resolve(e.spec, file, read);
      if (r && !seen.has(r)) {
        seen.add(r);
        walk(r, [...path, file]);
      }
    }
  };
  walk(entry, []);
  return [...new Set(out)];
}

function pureModules(dir = "src/lib", out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) pureModules(full, out);
    else if (/^(model|form|list)\.ts$/.test(e.name)) out.push(full);
    // Every module of src/lib/loads is pure except the server-only ones by design (review P5).
    else if (dir === "src/lib/loads" && /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) && !LOADS_SERVER_ONLY.has(e.name)) out.push(full);
  }
  return out;
}

/** The directive prologue of a module ("use client", "use server"), comments allowed before it. */
function prologue(file: string, text: string): Set<string> {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) break;
    out.add(st.expression.text);
  }
  return out;
}

// Rule 3: a "use client" module goes into the browser bundle with everything its value
// imports reach, so none of that may be server-only (next build fails on it). A "use server"
// module is only a reference there and is not followed; type-only imports are erased.
function clientViolations(files: string[], read: Read): string[] {
  const out: string[] = [];
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const f of files) {
    const text = read(f);
    if (text !== null && prologue(f, text).has("use client")) {
      parent.set(f, null);
      queue.push(f);
    }
  }
  const chain = (f: string): string => {
    const path: string[] = [];
    for (let c: string | null = f; c !== null; c = parent.get(c) ?? null) path.unshift(c);
    return path.join(" → ");
  };
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const e of imports(file, read(file)!)) {
      if (e.typeOnly) continue;
      if (SERVER_PACKAGES.has(e.spec)) {
        out.push(`${chain(file)} → ${e.spec}`);
        continue;
      }
      const r = resolve(e.spec, file, read);
      if (r === null || parent.has(r)) continue;
      const text = read(r)!;
      if (prologue(r, text).has("use server")) continue;
      if (isServerOnly(text)) {
        out.push(`${chain(file)} → ${r}`);
        continue;
      }
      parent.set(r, file);
      queue.push(r);
    }
  }
  return [...new Set(out)];
}

function sourceFiles(dir = "src", out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const disk: Read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);

describe("the scanner itself (non-vacuity)", () => {
  const files: Record<string, string> = {
    "src/lib/x/server.ts": 'import "server-only";\nexport interface T { a: string }\nexport const v = 1;\n',
    "src/lib/x/pure.ts": "export const p = 1;\n",
    "src/lib/x/via.ts": 'import { v } from "./server";\nexport const w = v;\n',
    "src/lib/x/typevia.ts": 'import type { T } from "./server";\nexport const t = (x: T) => x;\n',
    "src/lib/x/model.ts": 'import type { T } from "@/lib/x/server";\nexport type M = T;\n',
    "src/lib/x/list.ts": 'import { w } from "./via";\nexport const l = w;\n',
    "src/lib/x/form.ts": 'import { t } from "./typevia";\nimport { p } from "./pure";\nexport const f = [t, p];\n',
    "src/lib/x/headers.ts": 'import { cookies } from "next/headers";\nexport const c = cookies;\n',
  };
  const read: Read = (p) => files[p] ?? null;

  it("flags a direct type-only import of a server-only module", () => {
    expect(purityViolations("src/lib/x/model.ts", read)).toEqual(["src/lib/x/model.ts imports (type) src/lib/x/server.ts"]);
  });
  it("flags a value import that reaches one transitively", () => {
    expect(purityViolations("src/lib/x/list.ts", read)).toEqual(["src/lib/x/list.ts → src/lib/x/via.ts → src/lib/x/server.ts"]);
  });
  it("flags next/headers", () => {
    expect(purityViolations("src/lib/x/headers.ts", read)).toHaveLength(1);
  });
  it("does not follow erased type imports further down", () => {
    expect(purityViolations("src/lib/x/form.ts", read)).toEqual([]);
  });
});

describe("pure modules", () => {
  it("model, form and list modules reach nothing server-only", () => {
    const entries = [...pureModules(), ...EXTRA_PURE];
    expect(entries).toEqual(expect.arrayContaining(["src/lib/masterdata/form.ts", "src/lib/masterdata/list.ts", "src/lib/trucks/model.ts"]));
    // Every file under src/lib/loads except the server-only ones by design (review P5).
    expect(entries).toEqual(expect.arrayContaining(["src/lib/loads/status-machine.ts", "src/lib/loads/billing.ts", "src/lib/loads/validate.ts", "src/lib/loads/miles.ts"]));
    expect(entries).not.toContain("src/lib/loads/queries.ts");
    const bad = entries.flatMap((f) => purityViolations(f, disk));
    expect(bad, "Move the type into a pure file (e.g. src/lib/masterdata/types.ts).").toEqual([]);
  });
});

describe("client components: the scanner itself (non-vacuity)", () => {
  const files: Record<string, string> = {
    "src/c/widget.tsx": '"use client";\nimport { w } from "@/lib/y/helper";\nexport const W = w;\n',
    "src/lib/y/helper.ts": 'import { LIMIT } from "./server";\nexport const w = LIMIT;\n',
    "src/lib/y/server.ts": 'import "server-only";\nexport const LIMIT = 1;\n',
    "src/c/form.tsx": '// a comment first\n"use client";\nimport { save } from "@/lib/y/actions";\nimport type { T } from "@/lib/y/types-server";\nexport const F = (t: T) => save(t);\n',
    "src/lib/y/actions.ts": '"use server";\nimport { LIMIT } from "./server";\nexport async function save(n: number) { return LIMIT + n; }\n',
    "src/lib/y/types-server.ts": 'import "server-only";\nexport type T = number;\n',
    "src/c/page.tsx": 'import { LIMIT } from "@/lib/y/server";\nexport const P = LIMIT;\n',
    "src/c/cookie.tsx": '"use client";\nimport { cookies } from "next/headers";\nexport const C = cookies;\n',
  };
  const read: Read = (p) => files[p] ?? null;

  it("flags a server-only module reached through a pure one, and next/headers; skips actions, type imports and server components", () => {
    expect(clientViolations(Object.keys(files), read).sort()).toEqual([
      "src/c/cookie.tsx → next/headers",
      "src/c/widget.tsx → src/lib/y/helper.ts → src/lib/y/server.ts",
    ]);
  });
});

describe("client components", () => {
  it('no "use client" module reaches a server-only one', () => {
    const files = sourceFiles();
    expect(files).toEqual(expect.arrayContaining(["src/components/grid/layout-header.tsx", "src/lib/grid/prefs.ts"]));
    expect(clientViolations(files, disk), "A client component bundles what it imports: move the shared part into a pure file.").toEqual([]);
  });
});
