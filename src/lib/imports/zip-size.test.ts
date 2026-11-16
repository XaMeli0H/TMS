import ExcelJS from "exceljs";
import { checkZipSize, ZIP_LIMITS } from "./zip-size";

type Entry = { name: string; size: number; compressed?: number; offset?: number; extra?: Uint8Array };

/**
 * A zip's central directory and End of Central Directory record, written by
 * hand so the declared sizes can be anything. Local headers and data are left
 * out (the check never reads them); `prefix` stands in for them.
 */
function craftZip(entries: Entry[], opts: { declaredEntries?: number; zip64Locator?: boolean; comment?: string | Uint8Array; gap?: number } = {}): Uint8Array {
  const enc = new TextEncoder();
  const headers = entries.map((e, i) => {
    const name = enc.encode(e.name);
    const extra = e.extra ?? new Uint8Array(0);
    const h = new Uint8Array(46 + name.length + extra.length);
    const v = new DataView(h.buffer);
    v.setUint32(0, 0x02014b50, true);
    v.setUint32(20, e.compressed ?? 0, true);
    v.setUint32(24, e.size, true);
    v.setUint16(28, name.length, true);
    v.setUint16(30, extra.length, true);
    // Each entry's (empty) local header gets its own 30 bytes in the prefix.
    v.setUint32(42, e.offset ?? 30 * i, true);
    h.set(name, 46);
    h.set(extra, 46 + name.length);
    return h;
  });
  const cdSize = headers.reduce((n, h) => n + h.length, 0);
  const prefix = Math.max(64, 30 * entries.length + Math.max(0, ...entries.map((e) => Math.min(e.compressed ?? 0, 4096))));
  const locator = opts.zip64Locator ? 20 : 0;
  const gap = opts.gap ?? 0;
  const comment = typeof opts.comment === "string" || opts.comment === undefined ? enc.encode(opts.comment ?? "") : opts.comment;
  const out = new Uint8Array(prefix + cdSize + gap + locator + 22 + comment.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  let at = prefix;
  for (const h of headers) {
    out.set(h, at);
    at += h.length;
  }
  at += gap;
  if (opts.zip64Locator) {
    v.setUint32(at, 0x07064b50, true);
    at += 20;
  }
  const count = opts.declaredEntries ?? entries.length;
  v.setUint32(at, 0x06054b50, true);
  v.setUint16(at + 8, count, true);
  v.setUint16(at + 10, count, true);
  v.setUint32(at + 12, cdSize, true);
  v.setUint32(at + 16, prefix, true);
  v.setUint16(at + 20, comment.length, true);
  out.set(comment, at + 22);
  return out;
}

const MB = 1024 * 1024;

describe("checkZipSize", () => {
  it("passes a normal small workbook written by exceljs", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Trucks");
    ws.addRow(["Unit number", "VIN"]);
    for (let i = 0; i < 200; i++) ws.addRow([String(1000 + i), `1FUJGLDR5CSBK${String(i).padStart(4, "0")}`]);
    const verdict = checkZipSize(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.entries).toBeGreaterThan(3);
      expect(verdict.totalBytes).toBeGreaterThan(0);
      expect(verdict.totalBytes).toBeLessThan(ZIP_LIMITS.totalBytes);
    }
  });

  it("passes a crafted directory within the limits, with a trailing comment (non-vacuity of the crafted files)", () => {
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 * MB }, { name: "b.xml", size: 1000 }], { comment: "hello" }))).toMatchObject({ ok: true, entries: 2, totalBytes: 10 * MB + 1000 });
  });

  it("refuses bytes that are not a zip", () => {
    expect(checkZipSize(new TextEncoder().encode("Unit number,VIN\n1031,1FUJ\n"))).toEqual({ ok: false, reason: "not_zip" });
    expect(checkZipSize(new Uint8Array(0))).toEqual({ ok: false, reason: "not_zip" });
    // A zip's first bytes without a directory.
    expect(checkZipSize(new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(100).fill(0)]))).toEqual({ ok: false, reason: "not_zip" });
  });

  it("refuses a damaged directory: fewer headers than declared, or a directory past the end record", () => {
    const zip = craftZip([{ name: "a.xml", size: 10 }], { declaredEntries: 2 });
    expect(checkZipSize(zip)).toEqual({ ok: false, reason: "not_zip" });
    const bad = craftZip([{ name: "a.xml", size: 10 }]);
    const v = new DataView(bad.buffer);
    v.setUint32(bad.length - 22 + 16, bad.length, true);
    expect(checkZipSize(bad)).toEqual({ ok: false, reason: "not_zip" });
  });

  it("refuses an entry declared larger than the per-entry limit", () => {
    expect(checkZipSize(craftZip([{ name: "xl/worksheets/sheet1.xml", size: 0xfffffff0 }]))).toEqual({ ok: false, reason: "entry_too_large" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: ZIP_LIMITS.entryBytes + 1 }]))).toEqual({ ok: false, reason: "entry_too_large" });
  });

  it("refuses a declared total over the limit even when each entry is under its own", () => {
    const parts = [1, 2].map((i) => ({ name: `part${i}.xml`, size: 29 * MB }));
    expect(checkZipSize(craftZip(parts))).toEqual({ ok: false, reason: "too_large" });
  });

  it("refuses more entries than allowed", () => {
    const many = Array.from({ length: ZIP_LIMITS.entries + 1 }, (_, i) => ({ name: `f${i}`, size: 1 }));
    expect(checkZipSize(craftZip(many))).toEqual({ ok: false, reason: "too_many_entries" });
    const atLimit = many.slice(0, ZIP_LIMITS.entries);
    expect(checkZipSize(craftZip(atLimit)).ok).toBe(true);
  });

  it("refuses any zip64 marker: a 0xFFFFFFFF size, a 0xFFFF entry count, or the zip64 locator", () => {
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 0xffffffff }]))).toEqual({ ok: false, reason: "zip64" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, compressed: 0xffffffff }]))).toEqual({ ok: false, reason: "zip64" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }], { declaredEntries: 0xffff }))).toEqual({ ok: false, reason: "zip64" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }], { zip64Locator: true }))).toEqual({ ok: false, reason: "zip64" });
  });

  it("returns the parsed entries of a real workbook, each local header in range and in order", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Trucks").addRow(["Unit number"]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const verdict = checkZipSize(bytes);
    expect(verdict.ok).toBe(true);
    if (!verdict.ok) return;
    expect(verdict.files).toHaveLength(verdict.entries);
    expect(verdict.files.map((f) => f.name)).toContain("xl/workbook.xml");
    for (const f of verdict.files) {
      expect([0, 8]).toContain(f.method);
      expect(f.localHeaderOffset + 30 + f.compressedSize).toBeLessThanOrEqual(verdict.centralDirOffset);
    }
  });

  it("refuses a second End of Central Directory signature in the trailing window", () => {
    // A complete second record hidden in the comment of the first: both end exactly at the end of the file.
    const inner = new Uint8Array(22);
    new DataView(inner.buffer).setUint32(0, 0x06054b50, true);
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }], { comment: inner }))).toEqual({ ok: false, reason: "ambiguous" });
    // A bare signature in the comment is a second candidate too.
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }], { comment: new Uint8Array([0x50, 0x4b, 0x05, 0x06]) }))).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuses a record whose comment length does not end at the end of the file", () => {
    const zip = craftZip([{ name: "a.xml", size: 10 }], { comment: "hello" });
    new DataView(zip.buffer).setUint16(zip.length - 5 - 2, 4, true);
    expect(checkZipSize(zip)).toEqual({ ok: false, reason: "not_zip" });
  });

  it("refuses bytes between the directory and its end record (JSZip would shift every offset)", () => {
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }], { gap: 8 }))).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuses the same name twice", () => {
    expect(checkZipSize(craftZip([{ name: "xl/workbook.xml", size: 10 }, { name: "xl/workbook.xml", size: 10 }]))).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuses a Unicode Path extra field (JSZip would take the name from it)", () => {
    const extra = new Uint8Array([0x75, 0x70, 0x05, 0x00, 0x01, 0, 0, 0, 0x41]);
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, extra }]))).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("refuses entries that share or overlap a local header", () => {
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10 }, { name: "b.xml", size: 10, offset: 0 }]))).toEqual({ ok: false, reason: "ambiguous" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, compressed: 20 }, { name: "b.xml", size: 10, offset: 40 }]))).toEqual({ ok: false, reason: "ambiguous" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, compressed: 20 }, { name: "b.xml", size: 10, offset: 50 }])).ok).toBe(true);
  });

  it("refuses a local header offset or data past the directory", () => {
    const zip = craftZip([{ name: "a.xml", size: 10 }]);
    const cdOffset = new DataView(zip.buffer).getUint32(zip.length - 22 + 16, true);
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, offset: cdOffset }]))).toEqual({ ok: false, reason: "not_zip" });
    expect(checkZipSize(craftZip([{ name: "a.xml", size: 10, offset: cdOffset - 30, compressed: 1 }]))).toEqual({ ok: false, reason: "not_zip" });
  });
});
