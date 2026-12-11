// refreshTruckPhoto reads the open request by its own id first (the provider's closest
// frame may be older than the request), then the media list. A refusal closes the request
// and is the answer. Beside photo-request.test.ts, whose cases cover the list alone.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("tests pass their own client");
  },
}));

import { fakeAdmin, type Answer } from "./testing/fake-admin";
import { PHOTO_REQUEST_STALE_MS, refreshTruckPhoto } from "./photo-request";

const A = "00000000-0000-4000-8000-0000000000aa";
const NOW = new Date("2026-12-11T15:05:00.000Z");
const LIST = "/cameras/media";
const BY_ID = "/cameras/media/retrieval";
type Row = Record<string, unknown>;

function tables(request: Row, provider = "samsara") {
  return {
    telematics_connections: [{ organization_id: A, provider, config: {}, is_enabled: true }],
    trucks: [{ id: "t1", organization_id: A, external_vehicle_id: "v1", archived_at: null }],
    truck_photo_requests: [request],
    truck_camera_stills: [],
  } as Record<string, Row[]>;
}

function db(t: Record<string, Row[]>, upsert: () => Answer = () => ({ data: 1, error: null })) {
  return fakeAdmin({
    tables: t,
    updatable: ["truck_photo_requests"],
    rpc: (fn): Answer => {
      if (fn === "get_room_secret") return { data: "fake-token-0001", error: null };
      if (fn === "upsert_truck_camera_stills") return upsert();
      throw new Error(`unexpected rpc ${fn}`);
    },
  });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const page = (items: unknown[]) => json({ data: { media: items }, pagination: { endCursor: "", hasNextPage: false } });

function fetchOf(routes: { byId?: () => Response; list?: () => Response }) {
  const seen: { path: string; search: string; method: string }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ path: url.pathname, search: url.search, method: init?.method ?? "GET" });
    if (url.pathname === BY_ID) return (routes.byId ?? (() => json({ data: { media: [] } })))();
    if (url.pathname === LIST) return (routes.list ?? (() => page([])))();
    throw new Error(`unexpected call ${url.pathname}`);
  });
  return { fetch: fn as unknown as typeof fetch, seen };
}

/** Asked 5 minutes ago, at 15:00. */
const open = (o: Row = {}): Row => ({
  id: "p1",
  organization_id: A,
  truck_id: "t1",
  external_vehicle_id: "v1",
  retrieval_id: "r-1",
  requested_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
  fulfilled_at: null,
  ...o,
});
const item = (o: Row = {}) => ({
  vehicleId: "v1",
  input: "dashcamRoadFacing",
  mediaType: "image",
  status: "available",
  startTime: "2026-12-11T14:57:10Z",
  urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-12-11T23:01:00Z" },
  ...o,
});
const byId = (items: unknown[]) => () => json({ data: { media: items } });

describe("refreshTruckPhoto: the request's own id", () => {
  it("an image older than the request is stored and closes the request, without the list", async () => {
    const t = tables(open());
    const d = db(t);
    const f = fetchOf({ byId: byId([item()]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    expect(f.seen).toEqual([{ path: BY_ID, search: "?retrievalId=r-1", method: "GET" }]);
    expect(d.calls("upsert_truck_camera_stills")).toEqual([
      {
        p_org: A,
        p_rows: [
          { truck_id: "t1", external_vehicle_id: "v1", kind: "requested", taken_at: "2026-12-11T14:57:10.000Z", url: "https://example.invalid/still/asked.jpg", url_expires_at: "2026-12-11T23:01:00.000Z" },
        ],
      },
    ]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
  });

  it("the same frame in the list alone is not taken as the asked one (why the id is read)", async () => {
    const t = tables(open({ retrieval_id: null }));
    const d = db(t);
    const f = fetchOf({ list: () => page([{ ...item(), triggerReason: "api" }]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("pending");
    expect(f.seen.map((s) => s.path)).toEqual([LIST]);
    expect(d.calls("upsert_truck_camera_stills")).toEqual([]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("a refusal closes the request and is the answer; nothing is stored and the list is not asked", async () => {
    for (const [status, state] of [["invalid", "no_footage"], ["unavailable", "no_footage"], ["failed", "upload_failed"]] as const) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const t = tables(open());
        const d = db(t);
        const f = fetchOf({ byId: byId([item({ status, urlInfo: undefined })]) });
        expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe(state);
        expect(f.seen.map((s) => s.path)).toEqual([BY_ID]);
        expect(d.calls("upsert_truck_camera_stills")).toEqual([]);
        expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
        // Only the reason is logged: never a link, the id or the token.
        expect(warn.mock.calls.flat().join(" ")).toBe(`[photo] request refused by the provider: ${state}`);
      } finally {
        warn.mockRestore();
      }
    }
  });

  it("a refusal of a stale request is told too, and the next check finds no open request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const t = tables(open({ requested_at: new Date(NOW.getTime() - PHOTO_REQUEST_STALE_MS - 60_000).toISOString() }));
      const d = db(t);
      const f = fetchOf({ byId: byId([item({ status: "failed" })]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("upload_failed");
      expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
      expect(f.seen).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("still pending by id: the list is asked next, and an image there closes the request", async () => {
    const t = tables(open());
    const d = db(t);
    const f = fetchOf({
      byId: byId([item({ status: "pending", urlInfo: undefined })]),
      list: () => page([{ ...item({ startTime: "2026-12-11T15:01:00Z" }), triggerReason: "api" }]),
    });
    expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    expect(f.seen.map((s) => s.path)).toEqual([BY_ID, LIST]);
    expect(d.calls("upsert_truck_camera_stills")[0].p_rows).toEqual([expect.objectContaining({ kind: "requested", taken_at: "2026-12-11T15:01:00.000Z" })]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
  });

  it("pending by id and nothing in the list is pending, or stale past 30 minutes; the request stays open", async () => {
    const f = () => fetchOf({ byId: byId([item({ status: "pending", urlInfo: undefined })]) });
    const t = tables(open());
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f().fetch, now: () => NOW })).toBe("pending");
    expect(t.truck_photo_requests[0].fulfilled_at).toBeNull();
    const s = tables(open({ requested_at: new Date(NOW.getTime() - PHOTO_REQUEST_STALE_MS - 1000).toISOString() }));
    expect(await refreshTruckPhoto(A, "t1", { admin: db(s).client, fetch: f().fetch, now: () => NOW })).toBe("stale");
    expect(s.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("a failed read by id is not an answer: the list is still asked", async () => {
    for (const status of [404, 500]) {
      const t = tables(open());
      const f = fetchOf({ byId: () => json({ message: "no" }, status), list: () => page([{ ...item({ startTime: "2026-12-11T15:01:00Z" }), triggerReason: "api" }]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
      expect(f.seen.map((s) => s.path)).toEqual([BY_ID, LIST]);
    }
  });

  it("the provider asking to slow down ends the check: the list is not asked, the request waits", async () => {
    const t = tables(open());
    const f = fetchOf({ byId: () => json({ message: "slow down" }, 429), list: () => page([{ ...item({ startTime: "2026-12-11T15:01:00Z" }), triggerReason: "api" }]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("pending");
    expect(f.seen.map((s) => s.path)).toEqual([BY_ID]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("a request without an id is read from the list only", async () => {
    const t = tables(open({ retrieval_id: null }));
    const f = fetchOf({});
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("pending");
    expect(f.seen.map((s) => s.path)).toEqual([LIST]);
  });

  it("an image whose link has already run out is not stored; the request stays open", async () => {
    const t = tables(open());
    const d = db(t);
    const f = fetchOf({ byId: byId([item({ urlInfo: { url: "https://example.invalid/still/asked.jpg", urlExpiryTime: "2026-12-11T15:00:00Z" } })]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("pending");
    expect(d.calls("upsert_truck_camera_stills")).toEqual([]);
    expect(t.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  it("an image that could not be written leaves the request open", async () => {
    const t = tables(open());
    const d = db(t, () => ({ data: null, error: { code: "XX000", message: "boom" } }));
    const f = fetchOf({ byId: byId([item()]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("pending");
    expect(t.truck_photo_requests[0].fulfilled_at).toBeNull();
  });

  describe("an image that is not newer than the still the truck had", () => {
    /** The truck's stored still: taken at 14:58, before the request of 15:00. */
    const stored = (o: Row = {}): Row => ({ organization_id: A, truck_id: "t1", taken_at: "2026-12-11T14:58:00+00:00", received_at: "2026-12-11T14:59:00+00:00", ...o });

    it("closes the request and says that nothing newer came", async () => {
      for (const startTime of ["2026-12-11T14:57:10Z", "2026-12-11T14:58:00Z"]) {
        const t = tables(open());
        t.truck_camera_stills.push(stored());
        const d = db(t, () => ({ data: 0, error: null }));
        const f = fetchOf({ byId: byId([item({ startTime })]) });
        expect(await refreshTruckPhoto(A, "t1", { admin: d.client, fetch: f.fetch, now: () => NOW })).toBe("no_newer");
        expect(f.seen.map((s) => s.path)).toEqual([BY_ID]);
        expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
      }
    });

    it("an image newer than the stored still is the photo coming in", async () => {
      const t = tables(open());
      t.truck_camera_stills.push(stored({ taken_at: "2026-12-11T14:30:00+00:00" }));
      const f = fetchOf({ byId: byId([item()]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    });

    it("the sync re-writing the same still with a fresh link after the request changes nothing: still no newer photo", async () => {
      const t = tables(open());
      t.truck_camera_stills.push(stored({ received_at: "2026-12-11T15:04:00+00:00" }));
      const f = fetchOf({ byId: byId([item()]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("no_newer");
      expect(t.truck_photo_requests[0].fulfilled_at).toBe(NOW.toISOString());
    });

    it("no stored still at all: the image is the photo coming in", async () => {
      const t = tables(open());
      const f = fetchOf({ byId: byId([item()]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    });

    it("another room's still, or another truck's, does not count", async () => {
      const B = "00000000-0000-4000-8000-0000000000bb";
      const t = tables(open());
      t.truck_camera_stills.push(stored({ organization_id: B }), stored({ truck_id: "t2" }));
      const f = fetchOf({ byId: byId([item()]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    });

    it("a requested image in the list is taken after the request, so it is always the photo coming in", async () => {
      const t = tables(open());
      t.truck_camera_stills.push(stored());
      const f = fetchOf({ byId: byId([item({ status: "pending" })]), list: () => page([{ ...item({ startTime: "2026-12-11T15:01:00Z" }), triggerReason: "api" }]) });
      expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    });
  });

  it("another room's request is not touched", async () => {
    const B = "00000000-0000-4000-8000-0000000000bb";
    const t = tables(open());
    t.truck_photo_requests.push({ ...open(), id: "p2", organization_id: B });
    const f = fetchOf({ byId: byId([item()]) });
    expect(await refreshTruckPhoto(A, "t1", { admin: db(t).client, fetch: f.fetch, now: () => NOW })).toBe("fulfilled");
    expect(t.truck_photo_requests.find((r) => r.id === "p2")!.fulfilled_at).toBeNull();
  });
});
