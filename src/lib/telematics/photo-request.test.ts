import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("tests pass their own client");
  },
}));

import { fakeAdmin, type Answer } from "./testing/fake-admin";
import { PHOTO_REQUEST_STALE_MS, refreshTruckPhoto, requestTruckPhoto } from "./photo-request";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const USER = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-06T15:00:00.000Z");
type Row = Record<string, unknown>;

function tables(extra: { requests?: Row[]; linked?: boolean } = {}) {
  return {
    telematics_connections: [{ organization_id: A, provider: "samsara", config: {}, is_enabled: true }],
    trucks: [
      { id: "t1", organization_id: A, external_vehicle_id: extra.linked === false ? null : "v1", archived_at: null },
      { id: "t2", organization_id: B, external_vehicle_id: "v2", archived_at: null },
    ],
    truck_photo_requests: extra.requests ?? ([] as Row[]),
  } as Record<string, Row[]>;
}

function db(t: Record<string, Row[]>) {
  return fakeAdmin({
    tables: t,
    insertable: ["truck_photo_requests"],
    updatable: ["truck_photo_requests"],
    rpc: (fn, args): Answer => {
      if (fn === "get_room_secret") return { data: "fake-token-0001", error: null };
      if (fn === "upsert_truck_camera_stills") return { data: (args.p_rows as unknown[]).length, error: null };
      throw new Error(`unexpected rpc ${fn}`);
    },
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fetchOf(reply: (path: string, init?: RequestInit) => Response) {
  const seen: { path: string; method: string; body: unknown }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    return reply(url.pathname, init);
  });
  return { fetch: fn as unknown as typeof fetch, seen };
}

const RETRIEVAL = () => json({ data: { retrievalId: "r-1" } });

describe("requestTruckPhoto", () => {
  it("asks Samsara for a road-facing image now and stores the open request", async () => {
    const t = tables();
    const f = fetchOf(RETRIEVAL);
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toEqual({ ok: true });
    expect(f.seen).toEqual([
      {
        path: "/cameras/media/retrieval",
        method: "POST",
        body: { vehicleId: "v1", startTime: NOW.toISOString(), endTime: NOW.toISOString(), inputs: ["dashcamRoadFacing"], mediaType: "image" },
      },
    ]);
    expect(t.truck_photo_requests).toEqual([
      expect.objectContaining({ organization_id: A, truck_id: "t1", external_vehicle_id: "v1", retrieval_id: "r-1", requested_at: NOW.toISOString(), requested_by: USER }),
    ]);
  });

  it("a second request while one is open is already_requested, with no call", async () => {
    const t = tables({ requests: [{ id: "p1", organization_id: A, truck_id: "t1", requested_at: new Date(NOW.getTime() - 60_000).toISOString(), fulfilled_at: null }] });
    const f = fetchOf(RETRIEVAL);
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toEqual({ ok: false, code: "already_requested" });
    expect(f.seen).toEqual([]);
  });

  it("a stale open request (no photo for 30 minutes) is asked again in place", async () => {
    const old = new Date(NOW.getTime() - PHOTO_REQUEST_STALE_MS - 1000).toISOString();
    const t = tables({ requests: [{ id: "p1", organization_id: A, truck_id: "t1", retrieval_id: "r-0", requested_at: old, requested_by: null, fulfilled_at: null }] });
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: fetchOf(RETRIEVAL).fetch, now: () => NOW })).toEqual({ ok: true });
    expect(t.truck_photo_requests).toEqual([expect.objectContaining({ id: "p1", retrieval_id: "r-1", requested_at: NOW.toISOString(), requested_by: USER, fulfilled_at: null })]);
  });

  it("a stale request fulfilled while Samsara is asked again is not lost: the new ask is stored as a new open request", async () => {
    const old = new Date(NOW.getTime() - PHOTO_REQUEST_STALE_MS - 1000).toISOString();
    const t = tables({ requests: [{ id: "p1", organization_id: A, truck_id: "t1", retrieval_id: "r-0", requested_at: old, requested_by: null, fulfilled_at: null }] });
    const f = fetchOf(() => {
      // The card's check stores the late image and closes p1 meanwhile.
      t.truck_photo_requests[0].fulfilled_at = NOW.toISOString();
      return RETRIEVAL();
    });
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toEqual({ ok: true });
    expect(t.truck_photo_requests).toEqual([
      expect.objectContaining({ id: "p1", retrieval_id: "r-0", fulfilled_at: NOW.toISOString() }),
      expect.objectContaining({ organization_id: A, truck_id: "t1", retrieval_id: "r-1", requested_at: NOW.toISOString(), requested_by: USER }),
    ]);
    expect(t.truck_photo_requests[1].fulfilled_at ?? null).toBeNull();
  });

  it("a truck without a Samsara vehicle, or of another room, is not_linked", async () => {
    const f = fetchOf(RETRIEVAL);
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(tables({ linked: false })).client, fetch: f.fetch, now: () => NOW })).toEqual({ ok: false, code: "not_linked" });
    expect(await requestTruckPhoto(A, "t2", USER, { admin: db(tables()).client, fetch: f.fetch, now: () => NOW })).toEqual({ ok: false, code: "not_linked" });
    expect(f.seen).toEqual([]);
  });

  it("maps Samsara's refusals: 403 no_permission, 429 rate_limited, 500 unavailable; nothing is stored", async () => {
    for (const [status, code] of [[403, "no_permission"], [429, "rate_limited"], [500, "unavailable"]] as const) {
      const t = tables();
      const r = await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: fetchOf(() => json({ message: "no" }, status)).fetch, now: () => NOW });
      expect(r).toEqual({ ok: false, code });
      expect(t.truck_photo_requests).toEqual([]);
    }
  });

  it("on the simulator a truck without a stored id is linked as sim-<truck id> (the sync's match)", async () => {
    const t = tables({ linked: false });
    t.telematics_connections = [{ organization_id: A, provider: "simulator", config: {}, is_enabled: true }];
    t.trucks[0] = { ...t.trucks[0], unit_number: "101", vin: null };
    t.drivers = [];
    t.equipment_assignments = [];
    t.truck_trailer_hooks = [];
    t.trailers = [];
    t.loads = [];
    const d = db(t);
    expect(await requestTruckPhoto(A, "t1", USER, { admin: d.client, now: () => NOW })).toEqual({ ok: true });
    expect(t.truck_photo_requests).toEqual([expect.objectContaining({ organization_id: A, truck_id: "t1", external_vehicle_id: "sim-t1", requested_at: NOW.toISOString() })]);
  });

  it("a room without a connection is unavailable", async () => {
    const t = tables();
    t.telematics_connections.length = 0;
    expect(await requestTruckPhoto(A, "t1", USER, { admin: db(t).client, fetch: fetchOf(RETRIEVAL).fetch, now: () => NOW })).toEqual({ ok: false, code: "unavailable" });
  });
});

describe("refreshTruckPhoto", () => {
  const open = (ageMs: number): Row => ({ id: "p1", organization_id: A, truck_id: "t1", external_vehicle_id: "v1", retrieval_id: "r-1", requested_at: new Date(NOW.getTime() - ageMs).toISOString(), fulfilled_at: null });
  const media = (items: unknown[]) => json({ data: { media: items }, pagination: { endCursor: "", hasNextPage: false } });
  const image = (startTime: string) => ({
    vehicleId: "v1",
    input: "dashcamRoadFacing",
    mediaType: "image",
    triggerReason: "api",
    startTime,
    urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-12-07T03:00:00Z" },
  });

  it("no open request is fulfilled, with no call", async () => {
    const f = fetchOf(() => media([]));
    expect(await refreshTruckPhoto(A, "t1", { admin: db(tables()).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    expect(f.seen).toEqual([]);
  });

  it("a requested image taken after the request is stored as the still and closes the request", async () => {
    const t = tables({ requests: [open(120_000)] });
    const d = db(t);
    const r = await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: fetchOf(() => media([image("2026-12-06T14:59:00Z")])).fetch, now: () => NOW });
    expect(r).toBe("fulfilled");
    expect(d.calls("upsert_truck_camera_stills")).toEqual([{ p_org: A, p_rows: [expect.objectContaining({ truck_id: "t1", kind: "requested", taken_at: "2026-12-06T14:59:00.000Z" })] }]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
  });

  it("nothing yet is pending; after 30 minutes it is stale and still open", async () => {
    const t = tables({ requests: [open(10 * 60_000)] });
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: fetchOf(() => media([])).fetch, now: () => NOW })).toBe("pending");
    const s = tables({ requests: [open(PHOTO_REQUEST_STALE_MS + 1000)] });
    expect(await refreshTruckPhoto(A, "t1", { admin: db(s).client, fetch: fetchOf(() => media([])).fetch, now: () => NOW })).toBe("stale");
    expect(s.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("a provider failure while checking is pending, not an error", async () => {
    const t = tables({ requests: [open(60_000)] });
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: fetchOf(() => json({}, 500)).fetch, now: () => NOW })).toBe("pending");
  });
});
