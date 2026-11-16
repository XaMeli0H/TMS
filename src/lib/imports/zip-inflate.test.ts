import { constants, crc32, deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { readImportFile } from "./workbook";
import { verifyZipInflates } from "./zip-inflate";
import { checkZipSize, ZIP_LIMITS, type ZipLimits } from "./zip-size";

// The real inflate of an uploaded xlsx (security review): zips are written by
// hand here so the headers can say anything, with real local headers and data.

type Part = {
  name: string;
  /** The bytes as stored in the zip (already deflated for method 8). */
  data: Uint8Array;
  /** The uncompressed size written in both headers. */
  declared: number;
  method?: number;
  localMethod?: number;
  flags?: number;
  crc?: number;
  /** Flag bit 3: zero sizes in the local header, the real ones in a data descriptor after the data. */
  descriptor?: boolean;
  localSig?: number;
};

function buildZip(parts: Part[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const p of parts) {
    const name = enc.encode(p.name);
    const method = p.method ?? 8;
    const flags = (p.flags ?? 0) | (p.descriptor ? 0x0008 : 0);
    const crc = p.crc ?? 0;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, p.localSig ?? 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, p.localMethod ?? method, true);
    if (!p.descriptor) {
      lv.setUint32(14, crc, true);
      lv.setUint32(18, p.data.length, true);
      lv.setUint32(22, p.declared, true);
    }
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, p.data);
    let size = local.length + p.data.length;
    if (p.descriptor) {
      const dd = new Uint8Array(16);
      const dv = new DataView(dd.buffer);
      dv.setUint32(0, 0x08074b50, true);
      dv.setUint32(4, crc, true);
      dv.setUint32(8, p.data.length, true);
      dv.setUint32(12, p.declared, true);
      chunks.push(dd);
      size += dd.length;
    }
    const c = new Uint8Array(46 + name.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, p.data.length, true);
    cv.setUint32(24, p.declared, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    c.set(name, 46);
    central.push(c);
    offset += size;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, parts.length, true);
  ev.setUint16(10, parts.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, eocd];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const text = (s: string) => new TextEncoder().encode(s);
const stored = (name: string, s: string, extra: Partial<Part> = {}): Part => ({ name, data: text(s), declared: text(s).length, method: 0, crc: crc32(s), ...extra });
const deflated = (name: string, raw: Uint8Array, extra: Partial<Part> = {}): Part => ({ name, data: deflateRawSync(raw), declared: raw.length, method: 8, crc: crc32(raw), ...extra });

/** Both checks, the way workbook.ts runs them. */
function verify(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS) {
  const directory = checkZipSize(bytes, limits);
  if (!directory.ok) return directory;
  return verifyZipInflates(bytes, directory, limits);
}

const SMALL: ZipLimits = { totalBytes: 100_000, entryBytes: 64_000, entries: 10 };

/** A normal small workbook written by exceljs. */
async function exceljsWorkbook(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Trucks");
  ws.addRow(["Unit number", "VIN"]);
  for (let i = 0; i < 200; i++) ws.addRow([String(1000 + i), `1FUJGLDR5CSBK${String(i).padStart(4, "0")}`]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("verifyZipInflates", () => {
  it("passes a normal workbook written by exceljs, with its real total", async () => {
    const bytes = await exceljsWorkbook();
    const directory = checkZipSize(bytes);
    expect(directory.ok).toBe(true);
    if (!directory.ok) return;
    expect(verifyZipInflates(bytes, directory)).toEqual({ ok: true, totalBytes: directory.totalBytes });
  });

  it("passes hand-built stored and deflated entries (non-vacuity of the crafted files)", () => {
    const zip = buildZip([stored("a.xml", "<a/>"), deflated("b.xml", new Uint8Array(5000).fill(65))]);
    expect(verify(zip, SMALL)).toEqual({ ok: true, totalBytes: 4 + 5000 });
  });

  it("passes data descriptors (flag bit 3): the central directory's compressed size slices the data", () => {
    const zip = buildZip([deflated("a.xml", new Uint8Array(5000).fill(65), { descriptor: true }), stored("b.xml", "<b/>", { descriptor: true })]);
    expect(verify(zip, SMALL)).toEqual({ ok: true, totalBytes: 5000 + 4 });
  });

  it("passes an exceljs workbook rewritten with data descriptors, and the reader still reads it", async () => {
    const original = await exceljsWorkbook();
    const directory = checkZipSize(original);
    if (!directory.ok) throw new Error("the exceljs workbook should pass");
    const view = new DataView(original.buffer, original.byteOffset, original.byteLength);
    const parts: Part[] = directory.files.map((f) => {
      const local = f.localHeaderOffset;
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      return { name: f.name, data: original.slice(start, start + f.compressedSize), declared: f.declaredSize, method: f.method, crc: view.getUint32(local + 14, true), descriptor: true };
    });
    const rewritten = buildZip(parts);
    const rewrittenDir = checkZipSize(rewritten);
    expect(rewrittenDir.ok && rewrittenDir.files.every((f) => (f.flags & 0x0008) !== 0)).toBe(true);
    expect(verify(rewritten)).toMatchObject({ ok: true });
    const read = await readImportFile("xlsx", rewritten);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.grid.rows[1]?.[0]).toBe("1000");
  });

  it("refuses a deflate stream that inflates beyond its declared size (a lying header)", async () => {
    const raw = new Uint8Array(50_000);
    const zip = buildZip([deflated("xl/worksheets/sheet1.xml", raw, { declared: 1000 })]);
    expect(checkZipSize(zip, SMALL).ok).toBe(true);
    expect(verify(zip, SMALL)).toEqual({ ok: false, reason: "size_mismatch" });
    expect(verify(zip)).toEqual({ ok: false, reason: "size_mismatch" });
    expect(await readImportFile("xlsx", zip)).toEqual({ ok: false, code: "import_file_unreadable" });
  });

  it("refuses a deflate stream that inflates to less than declared", () => {
    expect(verify(buildZip([deflated("a.xml", new Uint8Array(1000), { declared: 2000 })]), SMALL)).toEqual({ ok: false, reason: "size_mismatch" });
  });

  it("refuses a stored entry whose declared size differs from its data", () => {
    expect(verify(buildZip([stored("a.xml", "<a/>", { declared: 40 })]), SMALL)).toEqual({ ok: false, reason: "size_mismatch" });
  });

  it("refuses an encrypted entry, in the central or the local header", () => {
    expect(verify(buildZip([stored("a.xml", "<a/>", { flags: 0x0001 })]), SMALL)).toEqual({ ok: false, reason: "encrypted" });
    const zip = buildZip([stored("a.xml", "<a/>")]);
    new DataView(zip.buffer).setUint16(6, 0x0001, true);
    expect(verify(zip, SMALL)).toEqual({ ok: false, reason: "encrypted" });
  });

  it("refuses an unknown method, or a local method that differs from the central one", () => {
    expect(verify(buildZip([stored("a.xml", "<a/>", { method: 12 })]), SMALL)).toEqual({ ok: false, reason: "method" });
    expect(verify(buildZip([stored("a.xml", "<a/>", { localMethod: 8 })]), SMALL)).toEqual({ ok: false, reason: "method" });
  });

  it("refuses a missing local header signature and a damaged deflate stream", () => {
    expect(verify(buildZip([stored("a.xml", "<a/>", { localSig: 0x12345678 })]), SMALL)).toEqual({ ok: false, reason: "local_header" });
    expect(verify(buildZip([{ name: "a.xml", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]), declared: 10, method: 8 }]), SMALL)).toEqual({ ok: false, reason: "corrupt" });
  });

  it("refuses data that runs into the central directory (a long local name)", () => {
    const zip = buildZip([stored("a.xml", "<a/>")]);
    // The local name length grows past the data: the slice would reach the directory.
    new DataView(zip.buffer).setUint16(26, 200, true);
    expect(verify(zip, SMALL)).toEqual({ ok: false, reason: "out_of_range" });
  });

  it("refuses a highly compressible entry over the per-entry limit while inflating no more than the cap", () => {
    // About 1 GB of zeros in about 1 MB: 1,024 sync-flushed deflate blocks of 1 MB each, then a final empty block.
    const block = deflateRawSync(new Uint8Array(1024 * 1024), { finishFlush: constants.Z_SYNC_FLUSH });
    const end = deflateRawSync(new Uint8Array(0));
    const bomb = new Uint8Array(block.length * 1024 + end.length);
    for (let i = 0; i < 1024; i++) bomb.set(block, i * block.length);
    bomb.set(end, block.length * 1024);
    const zip = buildZip([{ name: "xl/worksheets/sheet1.xml", data: bomb, declared: 1000, method: 8 }]);
    expect(zip.length).toBeLessThan(5 * 1024 * 1024);
    expect(verify(zip, SMALL)).toEqual({ ok: false, reason: "entry_too_large" });
  });

  it("refuses entries whose real total passes the total limit", () => {
    const raw = new Uint8Array(40_000).fill(66);
    const zip = buildZip([deflated("a.xml", raw), deflated("b.xml", raw), deflated("c.xml", raw)]);
    expect(verify(zip, SMALL)).toEqual({ ok: false, reason: "too_large" });
    // With the declared total checked first, the same file stops in zip-size.ts; the inflate step stops it on its own too.
    const directory = checkZipSize(zip, { ...SMALL, totalBytes: 1_000_000 });
    if (!directory.ok) throw new Error("should pass the declared check");
    expect(verifyZipInflates(zip, directory, SMALL)).toEqual({ ok: false, reason: "too_large" });
  });
});
