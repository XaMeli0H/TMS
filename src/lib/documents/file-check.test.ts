import { MAX_FILE_BYTES, SNIFF_BYTES, checkFile, fileExtension, sniffFileType } from "./file-check";

const bytes = (...xs: (number | string)[]) => {
  const out: number[] = [];
  for (const x of xs) {
    if (typeof x === "number") out.push(x);
    else for (const c of x) out.push(c.charCodeAt(0));
  }
  return new Uint8Array(out);
};

const PDF = bytes("%PDF-1.7\n", 0x25, 0xe2, 0xe3);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, "JFIF", 0);
const PNG = bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, "IHDR");
const HEIC = bytes(0, 0, 0, 0x18, "ftypheic", 0, 0, 0, 0, "mif1heic");
const HEIF_MIF1 = bytes(0, 0, 0, 0x1c, "ftypmif1", 0, 0, 0, 0, "mif1heic");
const AVIF = bytes(0, 0, 0, 0x1c, "ftypavif", 0, 0, 0, 0, "avifmif1");
const MP4 = bytes(0, 0, 0, 0x18, "ftypisom", 0, 0, 0, 0, "isomiso2");
const TIFF_LE = bytes("II", 0x2a, 0x00, 8, 0, 0, 0);
const TIFF_BE = bytes("MM", 0x00, 0x2a, 0, 0, 0, 8);

describe("sniffFileType (leading bytes)", () => {
  it.each([
    ["PDF", PDF, "pdf"],
    ["JPEG", JPEG, "jpeg"],
    ["PNG", PNG, "png"],
    ["HEIC (heic brand)", HEIC, "heic"],
    ["HEIF (mif1 brand)", HEIF_MIF1, "heic"],
    ["TIFF little-endian", TIFF_LE, "tiff"],
    ["TIFF big-endian", TIFF_BE, "tiff"],
  ] as const)("recognises %s", (_label, head, type) => {
    expect(sniffFileType(head)).toBe(type);
  });

  it.each([
    ["AVIF", AVIF],
    ["MP4", MP4],
    ["a GIF", bytes("GIF89a", 1, 0)],
    ["a ZIP (docx)", bytes("PK", 3, 4, 20, 0)],
    ["plain text claiming PDF later", bytes(" %PDF-1.4")],
    ["an HTML page", bytes("<!doctype html>")],
    ["nothing", new Uint8Array()],
    ["a truncated PNG signature", bytes(0x89, "PNG")],
    ["a truncated JPEG signature", bytes(0xff, 0xd8)],
  ] as const)("refuses %s", (_label, head) => {
    expect(sniffFileType(head)).toBeNull();
  });

  it("needs no more than SNIFF_BYTES", () => {
    expect(SNIFF_BYTES).toBeGreaterThanOrEqual(12);
    expect(sniffFileType(HEIC.slice(0, SNIFF_BYTES))).toBe("heic");
  });
});

describe("fileExtension", () => {
  it("takes the last extension in lower case", () => {
    expect(fileExtension("Scan.PDF")).toBe("pdf");
    expect(fileExtension("bol.final.jpeg")).toBe("jpeg");
    expect(fileExtension("IMG_0001.HEIC")).toBe("heic");
  });
  it("is null without one", () => {
    expect(fileExtension("scan")).toBeNull();
    expect(fileExtension(".pdf")).toBeNull();
    expect(fileExtension("scan.")).toBeNull();
    expect(fileExtension("")).toBeNull();
  });
});

describe("checkFile", () => {
  it("accepts each type with an agreeing extension and names the stored type", () => {
    expect(checkFile({ name: "rate con.pdf", size: 1200, head: PDF })).toEqual({ ok: true, type: "pdf", mime: "application/pdf", ext: "pdf" });
    expect(checkFile({ name: "bol.JPG", size: 1200, head: JPEG })).toEqual({ ok: true, type: "jpeg", mime: "image/jpeg", ext: "jpg" });
    expect(checkFile({ name: "bol.jpeg", size: 1200, head: JPEG })).toMatchObject({ ok: true, ext: "jpg" });
    expect(checkFile({ name: "pod.png", size: 1200, head: PNG })).toMatchObject({ ok: true, mime: "image/png", ext: "png" });
    expect(checkFile({ name: "IMG_4410.HEIC", size: 1200, head: HEIC })).toMatchObject({ ok: true, mime: "image/heic", ext: "heic" });
    expect(checkFile({ name: "IMG_4410.heif", size: 1200, head: HEIF_MIF1 })).toMatchObject({ ok: true, mime: "image/heic", ext: "heic" });
    expect(checkFile({ name: "fax.tiff", size: 1200, head: TIFF_LE })).toMatchObject({ ok: true, mime: "image/tiff", ext: "tif" });
    expect(checkFile({ name: "fax.tif", size: 1200, head: TIFF_BE })).toMatchObject({ ok: true, ext: "tif" });
  });

  it("refuses an empty file first", () => {
    expect(checkFile({ name: "x.pdf", size: 0, head: new Uint8Array() })).toEqual({ ok: false, code: "file_empty" });
  });

  it("allows exactly 25 MB and refuses one byte more", () => {
    expect(MAX_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(checkFile({ name: "x.pdf", size: MAX_FILE_BYTES, head: PDF }).ok).toBe(true);
    expect(checkFile({ name: "x.pdf", size: MAX_FILE_BYTES + 1, head: PDF })).toEqual({ ok: false, code: "file_too_large" });
  });

  it("refuses a type outside the five, whatever its name says", () => {
    expect(checkFile({ name: "x.pdf", size: 10, head: bytes("GIF89a") })).toEqual({ ok: false, code: "file_type_not_allowed" });
    expect(checkFile({ name: "x.docx", size: 10, head: bytes("PK", 3, 4) })).toEqual({ ok: false, code: "file_type_not_allowed" });
  });

  it("refuses contents that disagree with the extension, or no extension", () => {
    expect(checkFile({ name: "x.pdf", size: 10, head: JPEG })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(checkFile({ name: "x.png", size: 10, head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(checkFile({ name: "x.exe", size: 10, head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(checkFile({ name: "scan", size: 10, head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
  });

  it("refuses a size that is not a whole number of bytes", () => {
    expect(checkFile({ name: "x.pdf", size: Number.NaN, head: PDF })).toEqual({ ok: false, code: "invalid_input" });
    expect(checkFile({ name: "x.pdf", size: 1.5, head: PDF })).toEqual({ ok: false, code: "invalid_input" });
    expect(checkFile({ name: "x.pdf", size: -1, head: PDF })).toEqual({ ok: false, code: "invalid_input" });
  });
});
