// The grid's estimate reads (fix round 1, minors 5 and 7): skipped when the
// ETA column is hidden, degraded to no estimates when a telematics read fails
// (logged), chunked by 200 ids, always bound to the room.
import type { LoadListRow } from "@/types/database";

type Call = { table: string; eq: [string, unknown][]; inIds: number; select?: string };
const calls: Call[] = [];
let failTable: string | null = null;
const createClient = vi.fn();

function builder(table: string) {
  const call: Call = { table, eq: [], inIds: 0 };
  calls.push(call);
  const b: Record<string, unknown> = {};
  for (const m of ["order", "range", "neq", "is", "gte", "lt"]) b[m] = () => b;
  b.select = (cols: string) => {
    call.select = cols;
    return b;
  };
  b.eq = (c: string, v: unknown) => {
    call.eq.push([c, v]);
    return b;
  };
  b.in = (_c: string, ids: unknown[]) => {
    call.inIds = ids.length;
    return b;
  };
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) =>
    Promise.resolve(table === failTable ? { data: null, error: { message: "boom" } } : { data: [], error: null }).then(ok, bad);
  return b;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    createClient();
    return { from: (t: string) => builder(t) };
  },
}));

import { cardLiveInfo, getLiveData, getLoadLiveInfo, gridEstimates, LIVE_TRUCK_COLUMNS } from "./live-queries";

const ROOM = "11111111-1111-4111-8111-111111111111";
const rows = Array.from({ length: 450 }, (_, i) => ({ id: `L${i}`, status: "en_route_to_receiver", truck_id: `T${i}`, driver_id: `D${i}` }) as LoadListRow);
const NOW = new Date("2026-11-16T15:00:00Z");
const prefs = (hidden: string[]) => ({ order: [], hidden, widths: {} });

beforeEach(() => {
  calls.length = 0;
  failTable = null;
  createClient.mockClear();
});

describe("gridEstimates", () => {
  it("makes no read at all when the ETA column is hidden", async () => {
    const m = await gridEstimates(ROOM, rows, NOW, prefs(["eta"]));
    expect(m.size).toBe(0);
    expect(createClient).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("reads stops, positions and hours in chunks of 200, each bound to the room", async () => {
    await gridEstimates(ROOM, rows, NOW, null);
    const by = (t: string) => calls.filter((c) => c.table === t).map((c) => c.inIds);
    expect(by("load_stop_list")).toEqual([200, 200, 50]);
    expect(by("truck_positions")).toEqual([200, 200, 50]);
    expect(by("driver_hos")).toEqual([200, 200, 50]);
    expect(by("load_list")).toEqual([200, 200, 50]);
    expect(calls.every((c) => c.eq.some(([k, v]) => k === "organization_id" && v === ROOM))).toBe(true);
  });

  it("degrades to no estimates and logs when a telematics read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    failTable = "driver_hos";
    const m = await gridEstimates(ROOM, rows.slice(0, 3), NOW, null);
    expect(m.size).toBe(0);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

// Polish A, item 10: the card on /loads degrades like the grid; item 12: /live keeps throwing.
const ACTIVE = { id: "L1", status: "en_route_to_receiver", truck_id: "T1", driver_id: "D1" } as LoadListRow;

describe("cardLiveInfo (the card on /loads)", () => {
  it("is null, logged, when the position or hours read fails: the card renders without its live additions", async () => {
    for (const t of ["truck_positions", "driver_hos"]) {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      failTable = t;
      expect(await cardLiveInfo(ROOM, ACTIVE, [], NOW)).toBeNull();
      expect(log).toHaveBeenCalledWith(expect.stringContaining("[live]"), expect.anything());
      log.mockRestore();
    }
  });

  it("is the live info when the reads succeed, bound to the room", async () => {
    expect(await cardLiveInfo(ROOM, ACTIVE, [], NOW)).toEqual({ estimate: null, hos: null, position: null, chained: [] });
    // The truck's other active loads (load_list) decide whether this load is queued behind one (fix wave C-1).
    expect(calls.map((c) => c.table).sort()).toEqual(["driver_hos", "load_list", "truck_positions"]);
    expect(calls.every((c) => c.eq.some(([k, v]) => k === "organization_id" && v === ROOM))).toBe(true);
  });
});

describe("the live trucks read", () => {
  it("names its columns (the plate included, never *) and is bound to the room", async () => {
    await getLiveData(ROOM, "America/Chicago", NOW);
    const read = calls.find((c) => c.table === "live_truck_list")!;
    expect(read.select).toBe(LIVE_TRUCK_COLUMNS);
    expect(read.select).not.toContain("*");
    expect(LIVE_TRUCK_COLUMNS.split(", ")).toEqual(expect.arrayContaining(["truck_id", "unit_number", "plate_number", "lat", "lng", "located_at", "is_free", "active_load_id"]));
    expect(read.eq).toContainEqual(["organization_id", ROOM]);
  });
});

describe("/live keeps throwing on a failed telematics read (it is that screen's data)", () => {
  it("getLiveData rejects when the live trucks read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    failTable = "live_truck_list";
    await expect(getLiveData(ROOM, "America/Chicago", NOW)).rejects.toThrow("live trucks read failed");
    log.mockRestore();
  });

  it("getLoadLiveInfo (the card on /live) rejects when the position or hours read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    failTable = "truck_positions";
    await expect(getLoadLiveInfo(ROOM, ACTIVE, [], NOW)).rejects.toThrow("position read failed");
    failTable = "driver_hos";
    await expect(getLoadLiveInfo(ROOM, ACTIVE, [], NOW)).rejects.toThrow("hours read failed");
    log.mockRestore();
  });
});
