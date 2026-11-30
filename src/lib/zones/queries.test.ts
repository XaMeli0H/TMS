type Call = { table: string; eq: [string, unknown][]; not: [string, string, unknown][]; is: [string, unknown][]; order: string[]; select?: string };
const calls: Call[] = [];
let data: unknown[] = [];

function builder(table: string) {
  const call: Call = { table, eq: [], not: [], is: [], order: [] };
  calls.push(call);
  const b: Record<string, unknown> = {};
  b.range = () => b;
  b.select = (c: string) => ((call.select = c), b);
  b.eq = (c: string, v: unknown) => (call.eq.push([c, v]), b);
  b.not = (c: string, op: string, v: unknown) => (call.not.push([c, op, v]), b);
  b.is = (c: string, v: unknown) => (call.is.push([c, v]), b);
  b.order = (c: string) => (call.order.push(c), b);
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok, bad);
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));

// React's cache memoizes per server request and only inside one (outside, as in tests, it calls
// straight through): this stand-in keeps one memo per wrapped function, emptied before each test
// as a new request would.
const request = vi.hoisted(() => ({ memos: [] as Map<string, unknown>[] }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <A extends unknown[], R>(fn: (...a: A) => R) => {
    const memo = new Map<string, R>();
    request.memos.push(memo);
    return (...a: A): R => {
      const key = JSON.stringify(a);
      if (!memo.has(key)) memo.set(key, fn(...a));
      return memo.get(key)!;
    };
  },
}));

import { roomYardOptions, roomZones } from "./queries";

const ROOM = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  for (const m of request.memos) m.clear();
  calls.length = 0;
  data = [
    { id: "a", name: "Yard", zone_kind: "yard", lat: "41.5", lng: "-90.5", geofence_radius_m: 200 },
    { id: "b", name: "Bad", zone_kind: "shop", lat: null, lng: null, geofence_radius_m: 100 },
  ];
});

describe("roomZones", () => {
  it("reads live zones with coordinates of the room, by name then id, mapped", async () => {
    const zones = await roomZones(ROOM);
    expect(zones).toEqual([{ id: "a", name: "Yard", kind: "yard", lat: 41.5, lng: -90.5, radiusM: 200 }]);
    const c = calls[0];
    expect(c.table).toBe("places");
    expect(c.eq).toEqual([["organization_id", ROOM]]);
    expect(c.not).toEqual([["zone_kind", "is", null], ["lat", "is", null]]);
    expect(c.is).toEqual([["archived_at", null]]);
    expect(c.select).toBe("id, name, zone_kind, lat, lng, geofence_radius_m");
    expect(c.order).toEqual(["name", "id"]);
  });
});

describe("roomYardOptions", () => {
  it("asks for yards and maps to pick options", async () => {
    expect(await roomYardOptions(ROOM)).toEqual([
      { id: "a", label: "Yard", archived: false },
      { id: "b", label: "Bad", archived: false },
    ]);
    expect(calls[0].select).toBe("id, name, zone_kind, lat, lng, geofence_radius_m");
    expect(calls[0].order).toEqual(["name", "id"]);
    expect(calls[0].eq).toEqual([["organization_id", ROOM], ["zone_kind", "yard"]]);
  });

  it("is read once per request for the same room: the /trailers filters and its dialog share the read", async () => {
    const [a, b] = await Promise.all([roomYardOptions(ROOM), roomYardOptions(ROOM)]);
    expect(await roomYardOptions(ROOM)).toEqual(a);
    expect(b).toEqual(a);
    expect(calls).toHaveLength(1);
    // Another room is its own read.
    await roomYardOptions("22222222-2222-4222-8222-222222222222");
    expect(calls).toHaveLength(2);
  });
});
