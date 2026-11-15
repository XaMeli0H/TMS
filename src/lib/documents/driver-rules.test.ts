import {
  DRIVER_CODES,
  DRIVER_LIMIT,
  driverCodeForDb,
  driverFileRef,
  driverStatus,
  isDriverCode,
  MAX_DRIVER_BODY_BYTES,
  parseDriverConfirm,
  parseDriverFileRef,
  parseDriverStart,
} from "./driver-rules";
import { errorMessage } from "@/lib/errors/messages";

const FILE = "77777777-7777-4777-8777-777777777777";

describe("parseDriverStart", () => {
  it("takes one of the four driver kinds with a name and size the office would take", () => {
    expect(parseDriverStart({ kind: "pod", name: " IMG_0042.JPG ", size: 1200 })).toEqual({ ok: true, kind: "pod", name: "IMG_0042.JPG", size: 1200, ext: "jpg", mime: "image/jpeg" });
    expect(parseDriverStart({ kind: "lumper_receipt", name: "r.pdf", size: "88" })).toMatchObject({ ok: true, kind: "lumper_receipt", size: 88, ext: "pdf" });
  });

  it("refuses a rate confirmation, an unknown or missing kind", () => {
    for (const kind of ["rate_confirmation", "invoice", "", null, undefined, 3, ["pod"]]) {
      expect(parseDriverStart({ kind, name: "a.pdf", size: 10 })).toEqual({ ok: false, code: "document_kind_required" });
    }
  });

  it("refuses bodies that are not plain objects", () => {
    for (const body of [null, undefined, "pod", 7, [], ["pod", "a.pdf", 1]]) expect(parseDriverStart(body)).toEqual({ ok: false, code: "invalid_input" });
  });

  it("refuses names and sizes as planUpload does, with the driver's codes", () => {
    expect(parseDriverStart({ kind: "bol", name: "", size: 10 })).toEqual({ ok: false, code: "invalid_input" });
    expect(parseDriverStart({ kind: "bol", name: `${"a".repeat(260)}.pdf`, size: 10 })).toEqual({ ok: false, code: "file_name_too_long" });
    expect(parseDriverStart({ kind: "bol", name: "a.pdf", size: 0 })).toEqual({ ok: false, code: "file_empty" });
    expect(parseDriverStart({ kind: "bol", name: "a.pdf", size: 26 * 1024 * 1024 })).toEqual({ ok: false, code: "file_too_large" });
    expect(parseDriverStart({ kind: "bol", name: "a.exe", size: 10 })).toEqual({ ok: false, code: "file_type_not_allowed" });
    expect(parseDriverStart({ kind: "bol", name: "a.pdf", size: -1 })).toEqual({ ok: false, code: "invalid_input" });
    expect(parseDriverStart({ kind: "bol", name: "a.pdf", size: "1e3" })).toEqual({ ok: false, code: "invalid_input" });
    expect(parseDriverStart({ kind: "bol", name: { toString: () => "a.pdf" }, size: 10 })).toEqual({ ok: false, code: "invalid_input" });
  });
});

describe("file references", () => {
  it("are a lowercase uuid and a stored extension, nothing else", () => {
    expect(driverFileRef(FILE, "pdf")).toBe(`${FILE}.pdf`);
    expect(parseDriverFileRef(`${FILE}.heic`)).toEqual({ fileId: FILE, ext: "heic" });
    for (const bad of [`${FILE}.jpeg`, "ABCDEF00-7777-4777-8777-777777777777.pdf", `../${FILE}.pdf`, `a/${FILE}.pdf`, `${FILE}.pdf/`, `${FILE}`, "", 5, null]) {
      expect(parseDriverFileRef(bad)).toBeNull();
    }
    expect(() => driverFileRef("x", "pdf")).toThrow();
  });
});

describe("parseDriverConfirm", () => {
  it("takes a driver kind, a name and the start answer's reference", () => {
    expect(parseDriverConfirm({ kind: "bol", name: " scan.pdf ", file: `${FILE}.pdf` })).toEqual({ ok: true, kind: "bol", name: "scan.pdf", fileId: FILE, ext: "pdf" });
  });

  it("refuses a path with a room or load, another kind, a missing name", () => {
    expect(parseDriverConfirm({ kind: "bol", name: "a.pdf", file: `11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/${FILE}.pdf` })).toEqual({ ok: false, code: "invalid_input" });
    expect(parseDriverConfirm({ kind: "rate_confirmation", name: "a.pdf", file: `${FILE}.pdf` })).toEqual({ ok: false, code: "document_kind_required" });
    expect(parseDriverConfirm({ kind: "bol", name: "  ", file: `${FILE}.pdf` })).toEqual({ ok: false, code: "invalid_input" });
    expect(parseDriverConfirm({ kind: "bol", name: "x".repeat(256), file: `${FILE}.pdf` })).toEqual({ ok: false, code: "file_name_too_long" });
    expect(parseDriverConfirm("x")).toEqual({ ok: false, code: "invalid_input" });
  });
});

describe("answers", () => {
  it("one status for every dead link; the limiter and an outage have their own", () => {
    expect(driverStatus("link_inactive")).toBe(404);
    expect(driverStatus("upload_rate_limited")).toBe(429);
    expect(driverStatus("upload_unavailable")).toBe(503);
    expect(driverStatus("file_too_large")).toBe(422);
  });

  it("a full link answers as a dead one; unexpected database errors as unavailable", () => {
    expect(driverCodeForDb("link_full")).toBe("link_inactive");
    expect(driverCodeForDb("link_inactive")).toBe("link_inactive");
    expect(driverCodeForDb("invalid_input")).toBe("upload_failed");
    expect(driverCodeForDb("conflict")).toBe("upload_failed");
    expect(driverCodeForDb("document_file_missing")).toBe("document_file_missing");
    expect(driverCodeForDb(null)).toBe("upload_unavailable");
    expect(driverCodeForDb("permission denied for table loads")).toBe("upload_unavailable");
  });

  it("every code has its own sentence; link_inactive is the design's", () => {
    for (const c of DRIVER_CODES) {
      expect(isDriverCode(c)).toBe(true);
      expect(errorMessage(c)).not.toBe(errorMessage("no_such_code"));
    }
    expect(errorMessage("link_inactive")).toBe("This link is no longer active. Ask your dispatcher for a new one.");
    expect(isDriverCode("toString")).toBe(false);
  });

  it("limits leave room for a full link of 30 files and keep the body small", () => {
    expect(DRIVER_LIMIT.perLink).toBeGreaterThanOrEqual(30 * 2 * 2);
    expect(DRIVER_LIMIT.perIp).toBeGreaterThan(DRIVER_LIMIT.perLink);
    expect(MAX_DRIVER_BODY_BYTES).toBeLessThanOrEqual(4096);
  });
});
