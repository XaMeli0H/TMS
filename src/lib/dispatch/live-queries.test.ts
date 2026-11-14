// The grid's estimate reads (fix round 1, minors 5 and 7): skipped when the
// ETA column is hidden, degraded to no estimates when a telematics read fails
// (logged), chunked by 200 ids, always bound to the room.
import type { LoadListRow } from "@/types/database";

type Call = { table: string; eq: [string, unknown][]; inIds: number };
const calls: Call[] = [];
let failTable: string | null = null;
const createClient = vi.fn();

function builder(table: string) {
  const call: Call = { table, eq: [], inIds: 0 };
  calls.push(call);
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "range", "neq", "gte", "lt"]) b[m] = () => b;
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

import { gridEstimates } from "./live-queries";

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
