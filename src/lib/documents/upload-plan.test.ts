import { MAX_FILE_BYTES } from "./file-check";
import { formatFileSize, judgeStoredObject, planFile, planUpload, typeOfName } from "./upload-plan";

const bytes = (...xs: (number | string)[]) => {
  const out: number[] = [];
  for (const x of xs) {
    if (typeof x === "number") out.push(x);
    else for (const c of x) out.push(c.charCodeAt(0));
  }
  return new Uint8Array(out);
};
const PDF = bytes("%PDF-1.7\n", 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, "JFIF", 0, 1, 1, 0, 0);
const ORG = "11111111-1111-4111-8111-111111111111";
const LOAD = "22222222-2222-4222-8222-222222222222";
const FILE = "33333333-3333-4333-8333-333333333333";
const path = (ext: string) => `${ORG}/${LOAD}/${FILE}.${ext}`;

describe("typeOfName", () => {
  it.each([
    ["scan.PDF", "pdf"],
    ["IMG_0001.jpeg", "jpeg"],
    ["a.jpg", "jpeg"],
    ["photo.HEIF", "heic"],
    ["fax.tiff", "tiff"],
    ["x.png", "png"],
  ] as const)("%s → %s", (name, type) => expect(typeOfName(name)).toBe(type));

  it.each(["noext", ".pdf", "a.", "a.docx", "a.pdf.exe", "a.gif"])("%s → null", (name) => expect(typeOfName(name)).toBeNull());
});

describe("planUpload (before signing)", () => {
  it("plans the stored extension and mime from the name", () => {
    expect(planUpload({ kind: "pod", name: " IMG_0001.JPEG ", size: "2048" })).toEqual({ ok: true, kind: "pod", name: "IMG_0001.JPEG", size: 2048, ext: "jpg", mime: "image/jpeg" });
    expect(planUpload({ kind: "rate_confirmation", name: "rc.pdf", size: 10 })).toMatchObject({ ok: true, ext: "pdf", mime: "application/pdf" });
    expect(planUpload({ kind: "other", name: "scan.tiff", size: 10 })).toMatchObject({ ok: true, ext: "tif", mime: "image/tiff" });
  });

  it("refuses the kind first: missing, then unknown", () => {
    expect(planUpload({ kind: "", name: "a.pdf", size: 1 })).toEqual({ ok: false, field: "kind", code: "required" });
    expect(planUpload({ kind: null, name: "a.pdf", size: 1 })).toEqual({ ok: false, field: "kind", code: "required" });
    expect(planUpload({ kind: "invoice", name: "a.pdf", size: 1 })).toEqual({ ok: false, field: "kind", code: "invalid_choice" });
  });

  it.each([
    [{ name: "", size: 1 }, "required"],
    [{ name: "   ", size: 1 }, "required"],
    [{ name: 7, size: 1 }, "required"],
    [{ name: `${"a".repeat(252)}.pdf`, size: 1 }, "file_name_too_long"],
    [{ name: "a.pdf", size: "1.5" }, "invalid_input"],
    [{ name: "a.pdf", size: "-1" }, "invalid_input"],
    [{ name: "a.pdf", size: -1 }, "invalid_input"],
    [{ name: "a.pdf", size: undefined }, "invalid_input"],
    [{ name: "a.pdf", size: 0 }, "file_empty"],
    [{ name: "a.pdf", size: MAX_FILE_BYTES + 1 }, "file_too_large"],
    [{ name: "a.docx", size: 10 }, "file_type_not_allowed"],
    [{ name: "noext", size: 10 }, "file_type_not_allowed"],
  ] as const)("refuses the file %j: %s", (file, code) => {
    expect(planUpload({ kind: "bol", ...file })).toEqual({ ok: false, field: "file", code });
  });

  it("takes exactly 25 MB and a 255-character name", () => {
    expect(planUpload({ kind: "bol", name: "a.pdf", size: MAX_FILE_BYTES }).ok).toBe(true);
    expect(planUpload({ kind: "bol", name: `${"a".repeat(251)}.pdf`, size: 1 }).ok).toBe(true);
  });
});

describe("judgeStoredObject (after the upload)", () => {
  it("passes bytes, path and recorded type that agree", () => {
    expect(judgeStoredObject({ name: "pod.pdf", path: path("pdf"), size: 2000, contentType: "application/pdf", head: PDF })).toEqual({ ok: true, type: "pdf", mime: "application/pdf", ext: "pdf" });
    expect(judgeStoredObject({ name: "a.jpeg", path: path("jpg"), size: 2000, contentType: "image/jpeg; charset=binary", head: JPEG }).ok).toBe(true);
  });

  it("refuses JPEG bytes under a .pdf name, path and type (the bytes decide)", () => {
    expect(judgeStoredObject({ name: "pod.pdf", path: path("pdf"), size: 2000, contentType: "application/pdf", head: JPEG })).toEqual({ ok: false, code: "file_type_mismatch" });
  });

  it("refuses bytes that are none of the five types, an empty and an oversized object", () => {
    expect(judgeStoredObject({ name: "a.pdf", path: path("pdf"), size: 20, contentType: "application/pdf", head: bytes("<html><body>") })).toEqual({ ok: false, code: "file_type_not_allowed" });
    expect(judgeStoredObject({ name: "a.pdf", path: path("pdf"), size: 0, contentType: "application/pdf", head: PDF })).toEqual({ ok: false, code: "file_empty" });
    expect(judgeStoredObject({ name: "a.pdf", path: path("pdf"), size: MAX_FILE_BYTES + 1, contentType: "application/pdf", head: PDF })).toEqual({ ok: false, code: "file_too_large" });
  });

  it("refuses a recorded type or a path extension other than the bytes' type", () => {
    expect(judgeStoredObject({ name: "a.pdf", path: path("png"), size: 20, contentType: "application/pdf", head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(judgeStoredObject({ name: "a.pdf", path: path("pdf"), size: 20, contentType: "image/png", head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(judgeStoredObject({ name: "a.pdf", path: path("pdf"), size: 20, contentType: null, head: PDF })).toEqual({ ok: false, code: "file_type_mismatch" });
  });

  it("refuses a malformed object name", () => {
    expect(judgeStoredObject({ name: "a.pdf", path: `${ORG}/${LOAD}/x.pdf`, size: 20, contentType: "application/pdf", head: PDF })).toEqual({ ok: false, code: "invalid_input" });
  });
});

describe("formatFileSize", () => {
  it.each([
    [10, "1 KB"],
    [18_000, "18 KB"],
    [1024 * 1024, "1 MB"],
    [1.45 * 1024 * 1024, "1.4 MB"],
    [24.6 * 1024 * 1024, "25 MB"],
  ])("%d → %s", (n, text) => expect(formatFileSize(n)).toBe(text));
});

describe("planFile", () => {
  it("plans a file of an allowed type", () => {
    expect(planFile({ name: " Scan.JPEG ", size: "1024" })).toEqual({ ok: true, name: "Scan.JPEG", size: 1024, ext: "jpg", mime: "image/jpeg" });
    expect(planFile({ name: "a.pdf", size: MAX_FILE_BYTES })).toMatchObject({ ok: true, ext: "pdf", mime: "application/pdf" });
  });

  it.each([
    [{ name: undefined, size: 5 }, "required"],
    [{ name: "  ", size: 5 }, "required"],
    [{ name: `${"a".repeat(252)}.pdf`, size: 5 }, "file_name_too_long"],
    [{ name: "a.pdf", size: "abc" }, "invalid_input"],
    [{ name: "a.pdf", size: -1 }, "invalid_input"],
    [{ name: "a.pdf", size: 0 }, "file_empty"],
    [{ name: "a.pdf", size: MAX_FILE_BYTES + 1 }, "file_too_large"],
    [{ name: "a.exe", size: 5 }, "file_type_not_allowed"],
    [{ name: "noext", size: 5 }, "file_type_not_allowed"],
  ])("refuses %j as %s", (input, code) => {
    expect(planFile(input)).toEqual({ ok: false, field: "file", code });
  });
});

describe("judgeStoredObject on a room file path", () => {
  const roomPath = (ext: string) => `${ORG}/truck/${LOAD}/33333333-3333-4333-8333-333333333333.${ext}`;
  it("judges the bytes against the room file path's extension", () => {
    expect(judgeStoredObject({ name: "reg.pdf", path: roomPath("pdf"), size: 2000, contentType: "application/pdf", head: PDF }).ok).toBe(true);
    expect(judgeStoredObject({ name: "reg.pdf", path: roomPath("pdf"), size: 2000, contentType: "application/pdf", head: JPEG })).toEqual({ ok: false, code: "file_type_mismatch" });
    expect(judgeStoredObject({ name: "reg.pdf", path: "not/a/path.pdf", size: 2000, contentType: "application/pdf", head: PDF })).toEqual({ ok: false, code: "invalid_input" });
  });
});
