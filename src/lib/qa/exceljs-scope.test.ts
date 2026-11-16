// Scanner (Phase 12): exceljs, the spreadsheet library Import depends on, is
// a server dependency only (the design: "в браузер не попадает"). Under src/
// it is imported by one file, src/lib/imports/workbook.ts, which starts with
// `import "server-only"` (a client component that reached it would fail the
// build). Tests may import it to build workbooks.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = "src/lib/imports/workbook.ts";

function specifiers(text: string): string[] {
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
}

const isExceljs = (spec: string) => spec === "exceljs" || spec.startsWith("exceljs/");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

describe("exceljs scope", () => {
  it("the pattern finds static, dynamic and require imports (non-vacuity)", () => {
    expect(specifiers('import ExcelJS from "exceljs";').filter(isExceljs)).toHaveLength(1);
    expect(specifiers('const x = await import("exceljs");').filter(isExceljs)).toHaveLength(1);
    expect(specifiers('require("exceljs/dist/es5")').filter(isExceljs)).toHaveLength(1);
    expect(specifiers('import { x } from "exceljsx";').filter(isExceljs)).toHaveLength(0);
  });

  it("is imported only by src/lib/imports/workbook.ts, which is server-only", () => {
    const offenders = walk("src").filter((f) => f !== ALLOWED && specifiers(readFileSync(f, "utf8")).some(isExceljs));
    expect(offenders).toEqual([]);
    const text = readFileSync(ALLOWED, "utf8");
    expect(specifiers(text).some(isExceljs)).toBe(true);
    expect(text).toMatch(/^import "server-only";/);
  });
});
