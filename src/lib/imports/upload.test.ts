import { importObjectPath, isImportPathFor, planImportUpload } from "./upload";

const ORG = "00000000-0000-4000-8000-00000000000a";
const RUN = "00000000-0000-4000-8000-0000000000b1";

describe("planImportUpload", () => {
  it("takes .xlsx and .csv up to 5 MB, with a safe object name", () => {
    expect(planImportUpload({ name: "Trailers 2026 (final).xlsx", size: "2048" })).toEqual({
      ok: true,
      name: "Trailers 2026 (final).xlsx",
      kind: "xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      objectName: "Trailers_2026_final_.xlsx",
      size: 2048,
    });
    expect(planImportUpload({ name: "../../trucks.CSV", size: 10 })).toMatchObject({ ok: true, kind: "csv", contentType: "text/csv", objectName: "trucks.csv" });
    expect(planImportUpload({ name: "Водители.csv", size: 10 })).toMatchObject({ ok: true, objectName: "import.csv" });
  });

  it("refuses other types, empty or oversized files", () => {
    expect(planImportUpload({ name: "trucks.xls", size: 10 })).toEqual({ ok: false, code: "import_file_type" });
    expect(planImportUpload({ name: "scan.pdf", size: 10 })).toEqual({ ok: false, code: "import_file_type" });
    expect(planImportUpload({ name: "", size: 10 })).toEqual({ ok: false, code: "required" });
    expect(planImportUpload({ name: "a.csv", size: "x" })).toEqual({ ok: false, code: "required" });
    // FL-7: a 0-byte file is named as empty, not as a missing file.
    expect(planImportUpload({ name: "a.csv", size: "0" })).toEqual({ ok: false, code: "import_file_empty" });
    expect(planImportUpload({ name: "a.csv", size: 5 * 1024 * 1024 + 1 })).toEqual({ ok: false, code: "import_file_too_large" });
    expect(planImportUpload({ name: "a.csv", size: 5 * 1024 * 1024 })).toMatchObject({ ok: true });
  });
});

describe("object paths", () => {
  it("are <room>/<run>/<object> and nothing else", () => {
    const p = importObjectPath(ORG, RUN, "trucks.csv");
    expect(isImportPathFor(p, ORG, RUN)).toBe(true);
    expect(isImportPathFor(p, "00000000-0000-4000-8000-00000000000b", RUN)).toBe(false);
    expect(isImportPathFor(`${ORG}/${RUN}/../x.csv`, ORG, RUN)).toBe(false);
    expect(isImportPathFor(`${ORG}/${RUN}/a/b.csv`, ORG, RUN)).toBe(false);
    expect(isImportPathFor(`${ORG}/${RUN}/.hidden`, ORG, RUN)).toBe(false);
  });
});
