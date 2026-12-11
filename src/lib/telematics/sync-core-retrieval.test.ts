// The sync's camera step reads the open photo requests by their own ids too: the provider's
// closest frame may be older than the request, and then the media list never shows it as the
// asked one. Beside sync-core.test.ts (whose wrapped driver has no read by id), with the real
// Samsara driver over a fake fetch. No test makes a network request; the token is fake.
import { runRoomSync } from "./sync-core";
import { fakeAdmin } from "./testing/fake-admin";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const NOW = new Date("2026-11-14T15:00:00Z");
const now = () => NOW;
const CLAIM = "c1a1a000-0000-4000-8000-0000000000aa";
const LIST = "/cameras/media";
const BY_ID = "/cameras/media/retrieval";
type Row = Record<string, unknown>;

/** Room A: truck aa-t1 matched to vehicle v1 by its unit number. */
function rows(requests: Row[]): Record<string, Row[]> {
  return {
    telematics_connections: [{ organization_id: A, provider: "samsara", config: {}, feed_cursor: null, is_enabled: true }],
    trucks: [{ id: "aa-t1", organization_id: A, unit_number: "101", vin: null, external_vehicle_id: null, archived_at: null }],
    drivers: [{ id: "aa-d1", organization_id: A, driver_number: "D1", first_name: "Dana", last_name: "Reyes", external_driver_id: "sd1", archived_at: null }],
    trailers: [],
    trailer_positions: [],
    equipment_assignments: [],
    truck_trailer_hooks: [],
    loads: [],
    load_stops: [],
    truck_photo_requests: requests,
    truck_camera_stills: [],
  };
}

function db(tables: Record<string, Row[]>) {
  return fakeAdmin({
    tables,
    deletable: ["trailer_positions"],
    updatable: ["truck_photo_requests"],
    rpc: (fn, args) => {
      switch (fn) {
        case "claim_telematics_sync":
          return { data: CLAIM, error: null };
        case "get_room_secret":
          return { data: "fake-token-room-a-0001", error: null };
        case "upsert_truck_positions":
        case "upsert_driver_hos":
        case "upsert_truck_vitals":
        case "upsert_trailer_positions":
        case "upsert_truck_camera_stills":
          return { data: (args.p_rows as unknown[]).length, error: null };
        case "finish_telematics_sync":
          return { data: true, error: null };
        default:
          throw new Error(`unexpected rpc ${fn}`);
      }
    },
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (data: unknown[], endCursor = "") => json({ data, pagination: { endCursor, hasNextPage: false } });

function fakeFetch(camera: { list?: () => Response; byId?: (retrievalId: string) => Response }) {
  const seen: { path: string; retrievalId: string | null }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    seen.push({ path: url.pathname, retrievalId: url.searchParams.get("retrievalId") });
    switch (url.pathname) {
      case "/fleet/vehicles":
        return page([{ id: "v1", name: "Unit 101", vin: null }]);
      case "/fleet/vehicles/stats/feed":
        return page([{ id: "v1", gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8781, longitude: -87.6298, headingDegrees: 90, speedMilesPerHour: 52 }] }], "cur-1");
      case LIST:
        return (camera.list ?? (() => json({ data: { media: [] }, pagination: { endCursor: "", hasNextPage: false } })))();
      case BY_ID:
        return (camera.byId ?? (() => json({ data: { media: [] } })))(url.searchParams.get("retrievalId") ?? "");
      default:
        return page([]);
    }
  });
  return { fetch: fn as unknown as typeof fetch, seen, byId: () => seen.filter((s) => s.path === BY_ID).map((s) => s.retrievalId) };
}

const media = (o: Row = {}) => ({
  vehicleId: "v1",
  input: "dashcamRoadFacing",
  mediaType: "image",
  urlInfo: { url: "https://example.invalid/still/1.jpg", urlExpiryTime: "2026-11-15T02:30:00Z" },
  ...o,
});
const list = (items: unknown[]) => () => json({ data: { media: items }, pagination: { endCursor: "", hasNextPage: false } });
const retrieval = (items: unknown[]) => () => json({ data: { media: items } });
/** Asked at 14:50 with the provider's id r-1. */
const request = (o: Row = {}): Row => ({ id: "pr1", organization_id: A, truck_id: "aa-t1", external_vehicle_id: "v1", retrieval_id: "r-1", requested_at: "2026-11-14T14:50:00Z", fulfilled_at: null, ...o });
const asked = (o: Row = {}) => media({ status: "available", startTime: "2026-11-14T14:47:00Z", urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-11-15T02:30:00Z" }, ...o });

describe("runRoomSync: photo requests read by their own ids", () => {
  it("an image older than its request is stored as requested and closes the request", async () => {
    const tables = rows([request()]);
    const d = db(tables);
    const f = fakeFetch({ byId: retrieval([asked()]) });
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, stills: 1, rejectedStills: { future: 0, invalid: 0, unmatched: 0, expired: 0 } });
    expect(r.stillsSkipped).toBeUndefined();
    expect(f.byId()).toEqual(["r-1"]);
    expect(d.calls("upsert_truck_camera_stills")).toEqual([
      {
        p_org: A,
        p_rows: [
          { truck_id: "aa-t1", external_vehicle_id: "v1", kind: "requested", taken_at: "2026-11-14T14:47:00.000Z", url: "https://example.invalid/still/asked.jpg", url_expires_at: "2026-11-15T02:30:00.000Z" },
        ],
      },
    ]);
    expect(tables.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
    // The link never leaves the call.
    expect(JSON.stringify(r)).not.toContain("example.invalid");
  });

  it("a newer trip still is the one kept, and the answered request is closed all the same", async () => {
    const tables = rows([request()]);
    const d = db(tables);
    const f = fakeFetch({
      list: list([media({ triggerReason: "tripEndStill", startTime: "2026-11-14T14:45:00Z" })]),
      byId: retrieval([asked({ startTime: "2026-11-14T14:40:00Z" })]),
    });
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, stills: 1 });
    expect(d.calls("upsert_truck_camera_stills")[0].p_rows).toEqual([expect.objectContaining({ truck_id: "aa-t1", kind: "trip_end", taken_at: "2026-11-14T14:45:00.000Z" })]);
    expect(tables.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
  });

  it("an image not newer than the still the truck has leaves the request open (the card's check tells it)", async () => {
    const B = "00000000-0000-4000-8000-0000000000bb";
    for (const [taken, closed] of [["2026-11-14T14:47:00+00:00", false], ["2026-11-14T14:48:00+00:00", false], ["2026-11-14T14:46:59+00:00", true]] as const) {
      const tables = rows([request()]);
      tables.truck_camera_stills.push({ organization_id: A, truck_id: "aa-t1", taken_at: taken });
      const d = db(tables);
      const f = fakeFetch({ byId: retrieval([asked()]) });
      const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
      expect(r.stillsSkipped).toBeUndefined();
      expect(tables.truck_photo_requests[0].fulfilled_at).toBe(closed ? NOW.toISOString() : null);
    }
    // Another room's still of the same truck id does not count.
    const tables = rows([request()]);
    tables.truck_camera_stills.push({ organization_id: B, truck_id: "aa-t1", taken_at: "2026-11-14T14:48:00+00:00" });
    await runRoomSync(db(tables).client, A, { now, fetch: fakeFetch({ byId: retrieval([asked()]) }).fetch });
    expect(tables.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
  });

  it("a refused or still pending request stays open (the card's check tells the reason); the trip still is written as usual", async () => {
    for (const status of ["invalid", "unavailable", "failed", "pending"]) {
      const tables = rows([request()]);
      const d = db(tables);
      const f = fakeFetch({
        list: list([media({ triggerReason: "tripEndStill", startTime: "2026-11-14T14:30:00Z" })]),
        byId: retrieval([asked({ status, urlInfo: undefined })]),
      });
      const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
      expect(r).toMatchObject({ ok: true, stills: 1 });
      expect(d.calls("upsert_truck_camera_stills")[0].p_rows).toEqual([expect.objectContaining({ kind: "trip_end" })]);
      expect(tables.truck_photo_requests[0].fulfilled_at).toBeNull();
    }
  });

  it("a failed read by id does not fail the step: the list's stills are still written", async () => {
    const tables = rows([request()]);
    const d = db(tables);
    const f = fakeFetch({ list: list([media({ triggerReason: "tripEndStill", startTime: "2026-11-14T14:30:00Z" })]), byId: () => json({ message: "no" }, 500) });
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, stills: 1 });
    expect(r.stillsSkipped).toBeUndefined();
    expect(tables.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("an image whose link has run out is counted as rejected and leaves the request open", async () => {
    const tables = rows([request()]);
    const d = db(tables);
    const f = fakeFetch({ byId: retrieval([asked({ urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-11-14T14:59:00Z" } })]) });
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, stills: 0, rejectedStills: { expired: 1 } });
    expect(tables.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("only this room's open requests with an id are asked about", async () => {
    const tables = rows([
      request({ id: "pr-closed", retrieval_id: "r-closed", fulfilled_at: "2026-11-14T14:55:00Z" }),
      request({ id: "pr-other-room", organization_id: B, truck_id: "bb-t1", retrieval_id: "r-other" }),
      request({ id: "pr-unmatched", truck_id: "aa-t7", retrieval_id: "r-unmatched" }),
    ]);
    const f = fakeFetch({ byId: retrieval([asked()]) });
    await runRoomSync(db(tables).client, A, { now, fetch: f.fetch });
    expect(f.byId()).toEqual([]);
    for (const r of tables.truck_photo_requests.filter((x) => x.id !== "pr-closed")) expect(r.fulfilled_at).toBeNull();

    const noId = rows([request({ retrieval_id: null })]);
    const g = fakeFetch({ byId: retrieval([asked()]) });
    await runRoomSync(db(noId).client, A, { now, fetch: g.fetch });
    expect(g.byId()).toEqual([]);
    expect(noId.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("no open request: the retrieval is never asked", async () => {
    const f = fakeFetch({ list: list([media({ triggerReason: "tripEndStill", startTime: "2026-11-14T14:30:00Z" })]) });
    const r = await runRoomSync(db(rows([])).client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, stills: 1 });
    expect(f.byId()).toEqual([]);
  });
});
