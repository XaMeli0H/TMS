// @vitest-environment node
// The Storage files backup (docs/deployment.md, section 1a): manifest and path rules,
// project URL, the bucket decision and the workflow job.
import { readFileSync, readdirSync } from "node:fs";
import {
  BACKUP_BUCKETS,
  duplicateVerdict,
  isDuplicateError,
  storedSizeFromResponse,
  NOT_BACKED_UP_BUCKETS,
  objectFilePath,
  parseManifest,
  projectUrl,
  refillReadBack,
  restoreArgs,
  summary,
} from "../../../scripts/storage-backup-lib.mjs";

const ORG = "0b1c2d3e-0000-4000-8000-000000000001";

describe("parseManifest", () => {
  it("reads a row, nulls for empty columns, skips blank lines, accepts a trailing newline", () => {
    const name = `${ORG}/truck/t1/cert.pdf`;
    expect(parseManifest(`room-files\t${name}\t142\tapplication/pdf\n`)).toEqual([
      { bucket: "room-files", name, size: 142, mimetype: "application/pdf" },
    ]);
    expect(parseManifest(`load-documents\ta/b.jpg\t\t\n\nroom-files\tc.pdf\t0\t\n`)).toEqual([
      { bucket: "load-documents", name: "a/b.jpg", size: null, mimetype: null },
      { bucket: "room-files", name: "c.pdf", size: 0, mimetype: null },
    ]);
    expect(parseManifest("")).toEqual([]);
  });

  const good = "room-files\tok.pdf\t1\tapplication/pdf\n";
  it.each([
    ["3 columns", `${good}room-files\tx.pdf\t1\n`],
    ["a bucket that is not backed up", `${good}imports\tx.xlsx\t1\ttext/csv\n`],
    ["a size that is not digits", `${good}room-files\tx.pdf\t12a\tapplication/pdf\n`],
    ["an unsafe name", `${good}room-files\ta/../b\t1\tapplication/pdf\n`],
    ["a repeated object", `${good}${good}`],
  ])("refuses %s with the line number", (_label, text) => {
    expect(() => parseManifest(text)).toThrow("manifest line 2:");
  });
});

describe("objectFilePath", () => {
  it("puts the object under files/<bucket>/", () => {
    expect(objectFilePath("load-documents", `${ORG}/load1/f.jpg`)).toBe(`files/load-documents/${ORG}/load1/f.jpg`);
  });
  it.each(["", "/x", "../x", "a/../../x", "a//b", "a/./b", "a\\b", "a\u0000b", "x".repeat(1025)])(
    "refuses %j",
    (name) => {
      expect(() => objectFilePath("room-files", name)).toThrow("unsafe object name");
    },
  );
  it("refuses a bucket that is not backed up", () => {
    expect(() => objectFilePath("imports", "x")).toThrow("unsafe object name");
  });
});

describe("projectUrl", () => {
  it("uses the variable, without a trailing slash", () => {
    expect(projectUrl({ CLOUD_SUPABASE_URL: "https://x.example/" })).toBe("https://x.example");
  });
  it("treats an empty or blank variable as unset", () => {
    const db = "postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres";
    expect(projectUrl({ CLOUD_SUPABASE_URL: "", CLOUD_DB_URL: db })).toBe("https://abcdefghijklmnopqrst.supabase.co");
    expect(projectUrl({ CLOUD_SUPABASE_URL: "  \n", CLOUD_DB_URL: db })).toBe("https://abcdefghijklmnopqrst.supabase.co");
    expect(() => projectUrl({ CLOUD_SUPABASE_URL: " " })).toThrow("project ref not found in CLOUD_DB_URL");
  });
  it("derives the URL from the pooler and the direct connection strings", () => {
    expect(
      projectUrl({
        CLOUD_DB_URL: "postgresql://postgres.abcdefghijklmnopqrst:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
      }),
    ).toBe("https://abcdefghijklmnopqrst.supabase.co");
    expect(
      projectUrl({ CLOUD_DB_URL: "postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres" }),
    ).toBe("https://abcdefghijklmnopqrst.supabase.co");
  });
  it("throws without a ref", () => {
    expect(() => projectUrl({})).toThrow("project ref not found in CLOUD_DB_URL");
    expect(() => projectUrl({ CLOUD_DB_URL: "postgresql://postgres:pw@db.internal.example:5432/postgres" })).toThrow(
      "project ref not found in CLOUD_DB_URL",
    );
  });
});

describe("summary", () => {
  it("joins the counts in insertion order", () => {
    expect(summary({ objects: 3, bytes: 1200, failed: 0 })).toBe("objects: 3 · bytes: 1200 · failed: 0");
  });
});

describe("duplicateVerdict", () => {
  it("keeps a stored file of the same size", () => {
    expect(duplicateVerdict(142, { size: 142 })).toBe("already_there");
    expect(duplicateVerdict(0, { size: 0 })).toBe("already_there");
    expect(duplicateVerdict(null, { size: 7 })).toBe("already_there");
  });
  it("refills a row whose file is gone", () => {
    expect(duplicateVerdict(142, { missing: true })).toBe("refill");
  });
  it("never overwrites a file of another size", () => {
    expect(duplicateVerdict(142, { size: 141 })).toBe("different");
  });
  it("fails when the stored file cannot be read, unless the operator asked to refill those", () => {
    expect(duplicateVerdict(142, { error: true })).toBe("failed");
    expect(duplicateVerdict(142, { error: true }, { refillUnreadable: false })).toBe("failed");
    expect(duplicateVerdict(142, { error: true }, { refillUnreadable: true })).toBe("refill");
  });
  it("gives the same answers with and without the flag for readable and missing files", () => {
    const on = { refillUnreadable: true };
    expect(duplicateVerdict(142, { size: 142 }, on)).toBe("already_there");
    expect(duplicateVerdict(142, { size: 141 }, on)).toBe("different");
    expect(duplicateVerdict(142, { missing: true }, on)).toBe("refill");
  });
});

describe("refillReadBack", () => {
  it("counts a refill only when the stored file reads back at the archive's size", () => {
    expect(refillReadBack(142, { size: 142 })).toBe(true);
    expect(refillReadBack(0, { size: 0 })).toBe(true);
  });
  it("counts a refill that reads back missing, unreadable or of another size as lost", () => {
    expect(refillReadBack(142, { size: 141 })).toBe(false);
    expect(refillReadBack(142, { size: 0 })).toBe(false);
    expect(refillReadBack(142, { missing: true })).toBe(false);
    expect(refillReadBack(142, { error: true })).toBe(false);
  });
});

describe("restoreArgs", () => {
  it("reads the archive folder and the flags, in any order", () => {
    expect(restoreArgs(["r"])).toEqual({ root: "r", upload: false, refillUnreadable: false });
    expect(restoreArgs(["r", "--upload"])).toEqual({ root: "r", upload: true, refillUnreadable: false });
    expect(restoreArgs(["r", "--upload", "--refill-unreadable"])).toEqual({ root: "r", upload: true, refillUnreadable: true });
    expect(restoreArgs(["--refill-unreadable", "--upload", "r"])).toEqual({ root: "r", upload: true, refillUnreadable: true });
  });
  it.each([
    ["the refill flag without --upload", ["r", "--refill-unreadable"]],
    ["no folder", []],
    ["flags only", ["--upload"]],
    ["two folders", ["r", "s", "--upload"]],
    ["an empty folder name", [""]],
    ["a mistyped flag", ["r", "--uplaod"]],
    ["a shortened flag", ["r", "--upload", "--refill"]],
  ])("refuses %s", (_label, args) => {
    expect(restoreArgs(args)).toBeNull();
  });
});

describe("storedSizeFromResponse", () => {
  it("reads the total from a 206 Content-Range", () => {
    expect(storedSizeFromResponse({ status: 206, contentRange: "bytes 0-0/4521" })).toEqual({ size: 4521 });
  });
  it("reads an empty stored file from a 416", () => {
    expect(storedSizeFromResponse({ status: 416, contentRange: "bytes */0" })).toEqual({ size: 0 });
  });
  it("reads Content-Length from a 200", () => {
    expect(storedSizeFromResponse({ status: 200, contentLength: "900" })).toEqual({ size: 900 });
    expect(storedSizeFromResponse({ status: 200 })).toEqual({ error: true });
  });
  it("calls a 400 or 404 missing only when the body says not found", () => {
    expect(storedSizeFromResponse({ status: 400, body: { statusCode: "404", error: "Not found" } })).toEqual({ missing: true });
    expect(storedSizeFromResponse({ status: 404, body: { error: "NoSuchKey" } })).toEqual({ missing: true });
    expect(storedSizeFromResponse({ status: 400, body: { statusCode: "400", error: "InvalidJWT" } })).toEqual({ error: true });
    expect(storedSizeFromResponse({ status: 404 })).toEqual({ error: true });
    expect(storedSizeFromResponse({ status: 404, body: { statusCode: 404, error: "Not Found" } })).toEqual({ error: true });
    expect(storedSizeFromResponse({ status: 404, body: null })).toEqual({ error: true });
  });
  it("treats every other status as an error", () => {
    expect(storedSizeFromResponse({ status: 500, body: { statusCode: "404" } })).toEqual({ error: true });
    expect(storedSizeFromResponse({ status: 206 })).toEqual({ error: true });
  });
});

describe("isDuplicateError", () => {
  it("accepts the status code 409 only", () => {
    expect(isDuplicateError({ statusCode: "409" })).toBe(true);
    expect(isDuplicateError({ statusCode: 409 })).toBe(true);
    expect(isDuplicateError({ statusCode: "400", message: "The resource already exists" })).toBe(false);
    expect(isDuplicateError({ message: "Duplicate" })).toBe(false);
    expect(isDuplicateError(null)).toBe(false);
  });
});

describe("buckets", () => {
  it("every bucket a migration creates is either backed up or deliberately not", () => {
    const dir = "supabase/migrations";
    const ids = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
      const sql = readFileSync(`${dir}/${f}`, "utf8");
      for (const m of sql.matchAll(/insert into storage\.buckets\s*\(id[^)]*\)\s*values\s*\(\s*'([^']+)'/gi)) ids.add(m[1]);
    }
    expect(ids.size).toBeGreaterThan(0);
    for (const id of ids) {
      const hits = [BACKUP_BUCKETS, NOT_BACKED_UP_BUCKETS].filter((l) => l.includes(id)).length;
      expect(hits, `bucket ${id}`).toBe(1);
    }
  });
});

describe(".github/workflows/backup.yml", () => {
  const yml = readFileSync(".github/workflows/backup.yml", "utf8");
  const at = yml.indexOf("\n  files:");
  const dump = at === -1 ? yml : yml.slice(0, at);
  const files = at === -1 ? "" : yml.slice(at);

  it("has a files job with the guard, the key and the right buckets", () => {
    expect(at).toBeGreaterThan(-1);
    for (const part of [
      "retention-days: 3",
      "400 * 1024 * 1024",
      "actions: read",
      "CLOUD_SERVICE_ROLE_KEY",
      "scripts/backup-storage.mjs",
    ]) {
      expect(files).toContain(part);
    }
    const list = /bucket_id in \(([^)]*)\)/.exec(files);
    expect(list).not.toBeNull();
    const buckets = [...(list?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(buckets).toEqual([...BACKUP_BUCKETS]);
  });
  it("keeps the dump for 30 days", () => {
    expect(dump).toContain("retention-days: 30");
  });
});
