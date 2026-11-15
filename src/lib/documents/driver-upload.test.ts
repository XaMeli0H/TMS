// The driver upload link's server logic with fake I/O: the limiter first, then
// the token, then the body; one answer for every dead link; the token never
// leaves except as its hash; the object is always the link's own load's.
import { createHash } from "node:crypto";
import type { UploadLinkResolved } from "@/types/database";
import { driverConfirm, driverPage, driverStart, type DriverDeps } from "./driver-upload";

const ORG = "11111111-1111-4111-8111-111111111111";
const LOAD = "22222222-2222-4222-8222-222222222222";
const FILE = "77777777-7777-4777-8777-777777777777";
const TOKEN = "A".repeat(43);
const HASH = createHash("sha256").update(TOKEN).digest("hex");
const PDF_HEAD = new TextEncoder().encode("%PDF-1.7\n%abcdefg");

const LINK: UploadLinkResolved = {
  link_id: "33333333-3333-4333-8333-333333333333",
  organization_id: ORG,
  load_id: LOAD,
  expires_at: "2026-11-29T00:00:00Z",
  uploads_count: 2,
  uploads_left: 28,
  carrier_name: "Prairie Line Freight",
  load_number: "L-2611-0042",
  pickup_city: "Peoria",
  pickup_state: "IL",
  delivery_city: "Omaha",
  delivery_state: "NE",
};

type Calls = Record<string, unknown[][]>;
function fakes(over: Partial<DriverDeps> = {}): { deps: DriverDeps; calls: Calls } {
  const calls: Calls = { reserve: [], resolve: [], begin: [], sweep: [], sign: [], read: [], remove: [], file: [] };
  const deps: DriverDeps = {
    reserve: async (...a) => (calls.reserve.push(a), { ok: true }),
    resolve: async (...a) => (calls.resolve.push(a), a[0] === HASH ? LINK : null),
    begin: async (...a) => (calls.begin.push(a), null),
    sweep: async (...a) => (calls.sweep.push(a), 0),
    sign: async (...a) => (calls.sign.push(a), { signedUrl: `http://storage.test/upload/sign/load-documents/${a[2]}?token=jwt` }),
    read: async (...a) => (calls.read.push(a), { size: 2048, contentType: "application/pdf", head: PDF_HEAD }),
    remove: async (...a) => (calls.remove.push(a), true),
    file: async (...a) => (calls.file.push(a), { id: "44444444-4444-4444-8444-444444444444" }),
    newFileId: () => FILE,
    ...over,
  };
  return { deps, calls };
}

const startBody = { kind: "pod", name: "pod.pdf", size: 2048 };
const confirmBody = { kind: "pod", name: "pod.pdf", file: `${FILE}.pdf` };

describe("the gate: limiter, then token", () => {
  it("counts every request before looking at the token, live or not", async () => {
    for (const token of [TOKEN, "B".repeat(43), "short", "../../etc", ""]) {
      const { deps, calls } = fakes();
      await driverStart(token, "203.0.113.9", startBody, deps);
      expect(calls.reserve).toEqual([[token, "203.0.113.9"]]);
    }
  });

  it("a limited request is refused before any lookup", async () => {
    const { deps, calls } = fakes({ reserve: async () => ({ ok: false, limit: "ip" }) });
    expect(await driverStart(TOKEN, "ip", startBody, deps)).toEqual({ status: 429, body: { error: "upload_rate_limited" } });
    expect(calls.resolve).toEqual([]);
  });

  it("a limiter outage fails closed", async () => {
    const { deps, calls } = fakes({
      reserve: async () => {
        throw new Error("db down");
      },
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await driverConfirm(TOKEN, "ip", confirmBody, deps)).toEqual({ status: 503, body: { error: "upload_unavailable" } });
    expect(calls.resolve).toEqual([]);
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN);
    err.mockRestore();
  });

  it("malformed, unknown and dead tokens all get the same answer; only the hash is looked up", async () => {
    const answers = [];
    for (const token of ["short", "B".repeat(43), `${TOKEN}x`]) {
      const { deps, calls } = fakes();
      answers.push(await driverStart(token, "ip", startBody, deps));
      for (const [arg] of calls.resolve) expect(arg).toMatch(/^[0-9a-f]{64}$/);
    }
    const dead = fakes({ resolve: async () => null });
    answers.push(await driverStart(TOKEN, "ip", startBody, dead.deps));
    answers.push(await driverConfirm(TOKEN, "ip", confirmBody, dead.deps));
    for (const a of answers) expect(a).toEqual({ status: 404, body: { error: "link_inactive" } });
  });

  it("a dead link wins over a bad body (no hint about the body before the link is known)", async () => {
    const { deps } = fakes({ resolve: async () => null });
    expect(await driverStart(TOKEN, "ip", { kind: "rate_confirmation" }, deps)).toEqual({ status: 404, body: { error: "link_inactive" } });
  });
});

describe("the page", () => {
  it("shows the carrier, the load number and the two cities, nothing else", async () => {
    const { deps } = fakes();
    const r = await driverPage(TOKEN, "ip", deps);
    expect(r).toEqual({ ok: true, view: { carrier: "Prairie Line Freight", loadNumber: "L-2611-0042", pickup: "Peoria, IL", delivery: "Omaha, NE" } });
  });

  it("a dead link is one code", async () => {
    expect(await driverPage("nope", "ip", fakes().deps)).toEqual({ ok: false, code: "link_inactive" });
  });
});

describe("start", () => {
  it("signs an upload for a new object of the link's own load and tells the browser only <uuid>.<ext>", async () => {
    const { deps, calls } = fakes();
    const r = await driverStart(TOKEN, "ip", startBody, deps);
    expect(calls.sign).toEqual([[ORG, LOAD, `${ORG}/${LOAD}/${FILE}.pdf`]]);
    expect(r.status).toBe(200);
    expect(r.body.upload).toEqual({ url: expect.stringContaining("http://storage.test/"), file: `${FILE}.pdf`, contentType: "application/pdf" });
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
  });

  it("refuses a rate confirmation and a bad file", async () => {
    const { deps, calls } = fakes();
    expect((await driverStart(TOKEN, "ip", { ...startBody, kind: "rate_confirmation" }, deps)).body).toEqual({ error: "document_kind_required" });
    expect((await driverStart(TOKEN, "ip", { ...startBody, name: "a.html" }, deps)).body).toEqual({ error: "file_type_not_allowed" });
    expect((await driverStart(TOKEN, "ip", null, deps)).body).toEqual({ error: "invalid_input" });
    expect(calls.sign).toEqual([]);
  });

  it("counts the start on the link (by its hash) before signing, and sweeps the load's folder", async () => {
    const { deps, calls } = fakes();
    await driverStart(TOKEN, "ip", startBody, deps);
    expect(calls.begin).toEqual([[HASH]]);
    expect(calls.sweep).toEqual([[ORG, LOAD]]);
    expect(calls.sign).toHaveLength(1);
  });

  it("a link past its starts (or full) gets the dead-link answer and nothing is signed (ruling 1)", async () => {
    for (const code of ["link_full", "link_inactive"]) {
      const { deps, calls } = fakes({ begin: async () => ({ code: "P0001", message: code }) });
      expect(await driverStart(TOKEN, "ip", startBody, deps)).toEqual({ status: 404, body: { error: "link_inactive" } });
      expect(calls.sign).toEqual([]);
    }
  });

  it("a bad body is not counted as a start", async () => {
    const { deps, calls } = fakes();
    await driverStart(TOKEN, "ip", { ...startBody, name: "a.html" }, deps);
    expect(calls.begin).toEqual([]);
  });

  it("a failed count is unavailable, nothing signed", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps, calls } = fakes({ begin: async () => ({ code: "08006", message: "connection lost" }) });
    expect(await driverStart(TOKEN, "ip", startBody, deps)).toEqual({ status: 503, body: { error: "upload_unavailable" } });
    expect(calls.sign).toEqual([]);
    err.mockRestore();
  });

  it("a failed signature is unavailable", async () => {
    const { deps } = fakes({ sign: async () => null });
    expect(await driverStart(TOKEN, "ip", startBody, deps)).toEqual({ status: 503, body: { error: "upload_unavailable" } });
  });
});

describe("confirm", () => {
  it("sweeps the link's load folder", async () => {
    const { deps, calls } = fakes();
    await driverConfirm(TOKEN, "ip", confirmBody, deps);
    expect(calls.sweep).toEqual([[ORG, LOAD]]);
  });

  it("reads the object of the link's load, judges it and files it with the token's hash", async () => {
    const { deps, calls } = fakes();
    expect(await driverConfirm(TOKEN, "ip", confirmBody, deps)).toEqual({ status: 200, body: { received: true } });
    const path = `${ORG}/${LOAD}/${FILE}.pdf`;
    expect(calls.read).toEqual([[ORG, LOAD, path]]);
    expect(calls.file).toEqual([[HASH, { kind: "pod", path, name: "pod.pdf", size: 2048, mime: "application/pdf" }]]);
    expect(calls.remove).toEqual([]);
  });

  it("a missing object is refused and nothing is filed", async () => {
    const { deps, calls } = fakes({ read: async () => null });
    expect(await driverConfirm(TOKEN, "ip", confirmBody, deps)).toEqual({ status: 409, body: { error: "document_file_missing" } });
    expect(calls.file).toEqual([]);
  });

  it("bytes that are not what the name says are refused and removed", async () => {
    const { deps, calls } = fakes({ read: async () => ({ size: 10, contentType: "application/pdf", head: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]) }) });
    expect(await driverConfirm(TOKEN, "ip", confirmBody, deps)).toEqual({ status: 422, body: { error: "file_type_mismatch" } });
    expect(calls.remove).toEqual([[ORG, LOAD, `${ORG}/${LOAD}/${FILE}.pdf`]]);
    expect(calls.file).toEqual([]);
  });

  it("a stored object over 25 MB is refused and removed", async () => {
    const { deps, calls } = fakes({ read: async () => ({ size: 26 * 1024 * 1024, contentType: "application/pdf", head: PDF_HEAD }) });
    expect((await driverConfirm(TOKEN, "ip", confirmBody, deps)).body).toEqual({ error: "file_too_large" });
    expect(calls.remove.length).toBe(1);
  });

  it("a link that filled up meanwhile answers as a dead link and the object goes", async () => {
    const { deps, calls } = fakes({ file: async () => ({ error: { code: "P0001", message: "link_full" } }) });
    expect(await driverConfirm(TOKEN, "ip", confirmBody, deps)).toEqual({ status: 404, body: { error: "link_inactive" } });
    expect(calls.remove.length).toBe(1);
  });

  it("a path a document already names keeps its object", async () => {
    const { deps, calls } = fakes({ file: async () => ({ error: { code: "P0001", message: "conflict" } }) });
    expect((await driverConfirm(TOKEN, "ip", confirmBody, deps)).body).toEqual({ error: "upload_failed" });
    expect(calls.remove).toEqual([]);
  });

  it("an unexpected database error is unavailable and logged without the token", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps } = fakes({ file: async () => ({ error: { code: "XX000", message: "boom" } }) });
    expect((await driverConfirm(TOKEN, "ip", confirmBody, deps)).body).toEqual({ error: "upload_unavailable" });
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN);
    err.mockRestore();
  });

  it("refuses a full path or another kind before reading anything", async () => {
    const { deps, calls } = fakes();
    expect((await driverConfirm(TOKEN, "ip", { ...confirmBody, file: `${ORG}/${LOAD}/${FILE}.pdf` }, deps)).body).toEqual({ error: "invalid_input" });
    expect((await driverConfirm(TOKEN, "ip", { ...confirmBody, kind: "rate_confirmation" }, deps)).body).toEqual({ error: "document_kind_required" });
    expect(calls.read).toEqual([]);
  });
});
