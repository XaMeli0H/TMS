// "Add new vehicles automatically": the pure window rule, and the sweep's
// check against a recording fake of the service client and a fake Samsara.
// No test makes a network request; the token strings are obviously fake.
import { deadlineIn } from "./budget";
import { AUTO_IMPORT_INTERVAL_MS, autoImportDue } from "./auto-import";
import { runRoomSync, runSweep } from "./sync-core";
import { fakeAdmin, type Answer } from "./testing/fake-admin";

const A = "00000000-0000-4000-8000-0000000000aa";
const TOKEN = "fake-token-auto-import-0001";
const NOW = new Date("2026-11-16T15:00:00Z");
const now = () => NOW;
const CLAIM = "2026-11-16T15:00:00.123456+00:00";
const CLAIM_ID = "c1a1a000-0000-4000-8000-0000000000aa";

type Row = Record<string, unknown>;

describe("autoImportDue", () => {
  const base = { provider: "samsara" as const, auto_import: true, auto_import_checked_at: null };
  it("is due for Samsara with the switch on, never checked or checked 15 minutes ago or more", () => {
    expect(autoImportDue(base, NOW)).toBe(true);
    expect(autoImportDue({ ...base, auto_import_checked_at: new Date(NOW.getTime() - AUTO_IMPORT_INTERVAL_MS).toISOString() }, NOW)).toBe(true);
    expect(autoImportDue({ ...base, auto_import_checked_at: "not a time" }, NOW)).toBe(true);
  });
  it("is not due inside the window, with the switch off, or for the simulator", () => {
    expect(autoImportDue({ ...base, auto_import_checked_at: new Date(NOW.getTime() - AUTO_IMPORT_INTERVAL_MS + 1000).toISOString() }, NOW)).toBe(false);
    expect(autoImportDue({ ...base, auto_import: false }, NOW)).toBe(false);
    expect(autoImportDue({ ...base, auto_import: null }, NOW)).toBe(false);
    expect(autoImportDue({ provider: "samsara" }, NOW)).toBe(false);
    expect(autoImportDue({ ...base, provider: "simulator" }, NOW)).toBe(false);
  });
});

/** A Samsara room: truck 101 linked to v1 without a plate, truck 300 typed by hand. */
function rows(conn: Row = {}): Record<string, Row[]> {
  return {
    telematics_connections: [
      { organization_id: A, provider: "samsara", config: {}, feed_cursor: "stored-cursor", is_enabled: true, auto_import: true, auto_import_checked_at: null, ...conn },
    ],
    trucks: [
      { id: "t-101", organization_id: A, unit_number: "101", vin: null, external_vehicle_id: "v1", plate_number: null, archived_at: null },
      { id: "t-300", organization_id: A, unit_number: "300", vin: null, external_vehicle_id: null, plate_number: "MINE", archived_at: null },
      // Another room's truck with unit 202: must not stop room A from adding its 202.
      { id: "other-202", organization_id: "00000000-0000-4000-8000-0000000000bb", unit_number: "202", vin: null, external_vehicle_id: null, plate_number: null, archived_at: null },
    ],
    drivers: [],
    equipment_assignments: [],
    loads: [],
    load_stops: [],
  };
}

function db(tables: Record<string, Row[]>, override: (fn: string, args: Record<string, unknown>) => Answer | undefined = () => undefined) {
  let n = 0;
  return fakeAdmin({
    tables,
    rpc: (fn, args) => {
      const o = override(fn, args);
      if (o) return o;
      switch (fn) {
        case "telematics_enabled_rooms":
          return { data: [A], error: null };
        case "claim_telematics_sync":
          return { data: CLAIM_ID, error: null };
        case "get_room_secret":
          return { data: TOKEN, error: null };
        case "upsert_truck_positions":
        case "upsert_driver_hos":
          return { data: (args.p_rows as unknown[]).length, error: null };
        case "finish_telematics_sync":
          return { data: true, error: null };
        case "claim_telematics_auto_import":
          return { data: CLAIM, error: null };
        case "telematics_import_truck":
          return { data: { status: "created", id: `new-${++n}` }, error: null };
        case "finish_telematics_auto_import":
          return { data: (args.p_plates as unknown[]).length, error: null };
        default:
          throw new Error(`unexpected rpc ${fn}`);
      }
    },
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (data: unknown[], endCursor = "") => json({ data, pagination: { endCursor, hasNextPage: false } });
const VEHICLES = [
  { id: "v1", name: "Unit 101", vin: null, licensePlate: "p101" },
  { id: "v2", name: "202 Rafael", vin: null, licensePlate: "il 202" },
  { id: "v3", name: "Spare", vin: null },
  { id: "v4", name: "300", vin: null },
];

function fakeFetch(vehicles: () => Response = () => page(VEHICLES)) {
  const seen: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    seen.push(url.pathname + url.search);
    if (url.pathname === "/fleet/vehicles") return vehicles();
    if (url.pathname === "/fleet/vehicles/stats/feed") return page([], "cur-1");
    return page([]);
  });
  return { fetch: fn as unknown as typeof fetch, seen };
}

describe("the sweep's automatic import", () => {
  it("off: no claim, no import call, the sync is unchanged", async () => {
    const d = db(rows({ auto_import: false }));
    const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch });
    expect(r.ok).toBe(true);
    expect(r.autoImport).toBeUndefined();
    expect(d.rpcs.map((c) => c.fn).filter((f) => f.includes("auto_import") || f === "telematics_import_truck")).toEqual([]);
  });

  it("not due (checked 5 minutes ago): no claim, and the list is read once as always", async () => {
    const d = db(rows({ auto_import_checked_at: new Date(NOW.getTime() - 5 * 60_000).toISOString() }));
    const f = fakeFetch();
    await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(d.calls("claim_telematics_auto_import")).toEqual([]);
    expect(f.seen.filter((s) => s.startsWith("/fleet/vehicles?") || s === "/fleet/vehicles")).toHaveLength(1);
  });

  it("Sync now never runs the check", async () => {
    const d = db(rows());
    await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch, manual: true });
    expect(d.calls("claim_telematics_auto_import")).toEqual([]);
  });

  it("due: claims, adds the new vehicles with the button's rules, fills the empty plate of a linked truck, and reads every vehicle's latest position", async () => {
    const d = db(rows());
    const f = fakeFetch();
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r.ok).toBe(true);
    // v2 becomes truck 202 with its plate; v3 has no number: skipped, never created; v4 matches truck 300 by its unit (its typed plate stays).
    expect(d.calls("telematics_import_truck")).toEqual([
      {
        p_org: A,
        p_claim: CLAIM,
        p_row: { unit_number: "202", status: "active", vin: null, make: null, model: null, year: null, plate_number: "IL 202", external_vehicle_id: "v2", notes: "Provider name: 202 Rafael" },
      },
    ]);
    expect(d.calls("finish_telematics_auto_import")).toEqual([
      { p_org: A, p_claim: CLAIM, p_code: null, p_truck_ids: ["new-1"], p_skipped: 1, p_plates: [{ truck_id: "t-101", plate: "P101" }] },
    ]);
    expect(r.autoImport).toEqual({ added: 1, skipped: 1, plates: 1 });
    // A truck was added: the feed is read from the start (no stored cursor), so the new truck gets its position now.
    expect(f.seen.find((s) => s.startsWith("/fleet/vehicles/stats/feed"))).not.toContain("after=");
    // One vehicle list per run, the check included.
    expect(f.seen.filter((s) => s.split("?")[0] === "/fleet/vehicles")).toHaveLength(1);
    // Every read names the room.
    for (const q of d.queries) expect(q.ops.some((o) => o.name === "eq" && o.args[0] === "organization_id" && o.args[1] === A)).toBe(true);
    expect(JSON.stringify(d.rpcs.filter((c) => c.fn !== "get_room_secret"))).not.toContain(TOKEN);
  });

  it("nothing new: no truck call, and the finish carries nothing to audit", async () => {
    const d = db(rows());
    const f = fakeFetch(() => page([{ id: "v1", name: "Unit 101", vin: null }]));
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(d.calls("telematics_import_truck")).toEqual([]);
    expect(d.calls("finish_telematics_auto_import")).toEqual([{ p_org: A, p_claim: CLAIM, p_code: null, p_truck_ids: [], p_skipped: 0, p_plates: [] }]);
    expect(r.autoImport).toEqual({ added: 0, skipped: 0, plates: 0 });
    expect(f.seen.find((s) => s.startsWith("/fleet/vehicles/stats/feed"))).toContain("after=stored-cursor");
  });

  it("a claim another sweep holds: nothing is imported, the sync goes on", async () => {
    const d = db(rows(), (fn) => (fn === "claim_telematics_auto_import" ? { data: null, error: null } : undefined));
    const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch });
    expect(r.ok).toBe(true);
    expect(r.autoImport).toBeUndefined();
    expect(d.calls("telematics_import_truck")).toEqual([]);
  });

  it("the provider's list fails: the code is stored on the check (no provider text), and the sync reports its own failure", async () => {
    const d = db(rows());
    const f = fakeFetch(() => new Response(`upstream says Bearer ${TOKEN}`, { status: 500 }));
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: false, code: "unavailable", autoImport: { added: 0, code: "unavailable" } });
    expect(d.calls("finish_telematics_auto_import")).toEqual([{ p_org: A, p_claim: CLAIM, p_code: "unavailable", p_truck_ids: [], p_skipped: 0, p_plates: [] }]);
    expect(JSON.stringify(d.rpcs.filter((c) => c.fn !== "get_room_secret"))).not.toContain(TOKEN);
  });

  it("a failing truck write is recorded as internal and never fails the room's position sync", async () => {
    const d = db(rows(), (fn) => (fn === "telematics_import_truck" ? { data: null, error: { message: "boom" } } : undefined));
    const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch });
    expect(r.ok).toBe(true);
    expect(r.autoImport).toMatchObject({ added: 0, code: "internal" });
    expect(d.calls("finish_telematics_auto_import")[0]).toMatchObject({ p_code: "internal", p_truck_ids: [] });
    expect(d.calls("finish_telematics_sync")[0]).toMatchObject({ p_ok: true });
  });

  it("a claim lost meanwhile (switched off or reset) stops the writes and finishes nothing", async () => {
    const d = db(rows(), (fn) => (fn === "telematics_import_truck" ? { data: { status: "stale" }, error: null } : undefined));
    const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch });
    expect(r.ok).toBe(true);
    expect(r.autoImport).toMatchObject({ added: 0, code: "stale_claim" });
    expect(d.calls("finish_telematics_auto_import")).toEqual([]);
  });

  it("with too little time left no truck is written; the untried vehicles are counted as skipped", async () => {
    const d = db(rows());
    const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch().fetch, deadline: deadlineIn(15_000) });
    expect(d.calls("telematics_import_truck")).toEqual([]);
    expect(r.autoImport).toMatchObject({ added: 0, skipped: 2 });
  });

  it("runs inside the sweep, which calls it for a due room only", async () => {
    const d = db(rows());
    const results = await runSweep(d.client, { now, fetch: fakeFetch().fetch });
    expect(results).toHaveLength(1);
    expect(results[0].autoImport).toMatchObject({ added: 1 });
    expect(d.calls("claim_telematics_auto_import")).toEqual([{ p_org: A }]);
  });
});
