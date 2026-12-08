// The hook readers against a mocked client: every query is bound to the room,
// the order is stable, and a read error throws.
import { listHooks, openHookForTrailer, openHookForTruck } from "./hooks";
import type { SupabaseClient } from "@supabase/supabase-js";

const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "44444444-4444-4444-8444-444444444444";
const TRAILER = "55555555-5555-4555-8555-555555555555";

const SELECT = "id, truck_id, trailer_id, started_at, ended_at, note, trucks(unit_number), trailers(unit_number)";
const raw = { id: "h1", truck_id: TRUCK, trailer_id: TRAILER, started_at: "2026-12-01T00:00:00Z", ended_at: null, note: null, trucks: { unit_number: "1041" }, trailers: { unit_number: "T-12" } };
const row = { id: "h1", truck_id: TRUCK, truck_unit: "1041", trailer_id: TRAILER, trailer_unit: "T-12", started_at: "2026-12-01T00:00:00Z", ended_at: null, note: null };

function client(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const calls: [string, ...unknown[]][] = [];
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "limit", "maybeSingle"]) {
    b[m] = (...a: unknown[]) => {
      calls.push([m, ...a]);
      return b;
    };
  }
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result).then(ok, bad);
  return { supabase: { from: (t: string) => (calls.push(["from", t]), b) } as unknown as SupabaseClient, calls };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("openHookForTruck / openHookForTrailer", () => {
  it("returns the open hook with unit numbers, filtered by room and truck", async () => {
    const { supabase, calls } = client({ data: raw, error: null });
    expect(await openHookForTruck(supabase, ROOM, TRUCK)).toEqual(row);
    expect(calls).toEqual(expect.arrayContaining([["from", "truck_trailer_hooks"], ["eq", "organization_id", ROOM], ["eq", "truck_id", TRUCK], ["is", "ended_at", null]]));
    // The embeds the fixture already carries: a wrong embed name would still pass without this.
    expect(calls).toContainEqual(["select", SELECT]);
  });

  it("filters by trailer and returns null when none is open", async () => {
    const { supabase, calls } = client({ data: null, error: null });
    expect(await openHookForTrailer(supabase, ROOM, TRAILER)).toBeNull();
    expect(calls).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["eq", "trailer_id", TRAILER], ["is", "ended_at", null]]));
  });

  it("throws on a read error", async () => {
    const { supabase } = client({ data: null, error: { code: "08006", message: "lost" } });
    await expect(openHookForTruck(supabase, ROOM, TRUCK)).rejects.toThrow("hook load failed");
  });
});

describe("listHooks", () => {
  it("lists newest first with a stable order, in the room, limited", async () => {
    const { supabase, calls } = client({ data: [raw], error: null });
    expect(await listHooks(supabase, ROOM, { truckId: TRUCK }, 10)).toEqual([row]);
    expect(calls).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["eq", "truck_id", TRUCK], ["limit", 10]]));
    const orders = calls.filter((c) => c[0] === "order");
    expect(orders).toEqual([["order", "started_at", { ascending: false }], ["order", "id", { ascending: false }]]);
  });

  it("by trailer, default limit 50, and a null embed gives null units", async () => {
    const { supabase, calls } = client({ data: [{ ...raw, trucks: null, trailers: null }], error: null });
    const rows = await listHooks(supabase, ROOM, { trailerId: TRAILER });
    expect(rows[0]).toMatchObject({ truck_unit: null, trailer_unit: null });
    expect(calls).toEqual(expect.arrayContaining([["eq", "trailer_id", TRAILER], ["limit", 50]]));
  });

  it("throws on a read error", async () => {
    const { supabase } = client({ data: null, error: { code: "08006", message: "lost" } });
    await expect(listHooks(supabase, ROOM, { truckId: TRUCK })).rejects.toThrow("hooks load failed");
  });

  it("sends a whole limit within 1..100: a fraction is cut, a bad number is the default 50", async () => {
    for (const [given, sent] of [
      [0, 1],
      [500, 100],
      [7.6, 7],
      [Number.NaN, 50],
      [Number.POSITIVE_INFINITY, 50],
    ] as const) {
      const { supabase, calls } = client({ data: [], error: null });
      await listHooks(supabase, ROOM, { truckId: TRUCK }, given);
      expect(calls).toContainEqual(["limit", sent]);
      expect(calls).toContainEqual(["select", SELECT]);
    }
  });
});
