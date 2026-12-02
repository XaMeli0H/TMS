// estimateLoadRoute: the load form's planned miles and legs (read-only, no audit).
const ROOM = "11111111-1111-4111-8111-111111111111";
const P1 = "88888888-8888-4888-8888-888888888881";
const P2 = "88888888-8888-4888-8888-888888888882";
const FOREIGN = "88888888-8888-4888-8888-888888888889";
const TRUCK = "77777777-7777-4777-8777-777777777777";
const LOAD = "55555555-5555-4555-8555-555555555555";

const order: string[] = [];
const placesCalls: unknown[][] = [];
const optionsCalls: unknown[][] = [];
const routeCalls: unknown[][] = [];
let guardThrows = false;

vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    order.push(`guard:${a.join(",")}`);
    if (guardThrows) throw new Error("forbidden");
    return { userId: "u1", organization: { id: ROOM }, member: { id: "m1" } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: () => order.push("audit") }));
vi.mock("@/lib/loads/queries", () => ({
  getPlacesById: async (...a: unknown[]) => {
    order.push("places");
    placesCalls.push(a);
    return [
      { id: P1, name: "Prairie Foods DC", city: "Joliet", state: "IL", zip: null, timezone: "America/Chicago", lat: 41.52, lng: -88.08, is_banned: false },
      { id: P2, name: "Cascade Cold Storage", city: "Portland", state: "OR", zip: null, timezone: "America/Los_Angeles", lat: 45.51, lng: -122.67, is_banned: false },
    ];
  },
  getLoadFormOptions: async (...a: unknown[]) => {
    optionsCalls.push(a);
    return { drivers: [], trucks: [{ id: TRUCK, unit_number: "1031", holder_name: null, last_drop: { lat: 41.8781, lng: -87.6298 } }], trailers: [], members: [] };
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/loads/route-server", () => ({
  ROUTE_BUDGET_MS: 2500,
  routeFor: async (...a: unknown[]) => {
    routeCalls.push(a);
    const stops = a[2] as { lat: number | null; lng: number | null }[];
    const { legPairs, plannedLegs } = await import("@/lib/loads/route");
    return plannedLegs(legPairs(stops as never, a[3] as never), []);
  },
}));

import { estimateLoadRoute } from "./load-route";

beforeEach(() => {
  order.length = 0;
  placesCalls.length = 0;
  optionsCalls.length = 0;
  routeCalls.length = 0;
  guardThrows = false;
});

const stops = (...ids: string[]) => ids.map((place_id, i) => ({ place_id, stop_type: (i === 0 ? "pickup" : "delivery") as "pickup" | "delivery" }));

describe("estimateLoadRoute", () => {
  it("the guard runs first", async () => {
    guardThrows = true;
    await expect(estimateLoadRoute({ stops: stops(P1, P2), truck_id: null, load_id: null })).rejects.toThrow("forbidden");
    expect(order).toEqual(["guard:loads,edit"]);
  });

  it("more than 20 stops is invalid", async () => {
    await expect(estimateLoadRoute({ stops: stops(...Array.from({ length: 21 }, () => P1)), truck_id: null, load_id: null })).rejects.toMatchObject({ code: "invalid" });
    expect(order).toEqual(["guard:loads,edit"]);
  });

  it("a malformed input is invalid", async () => {
    await expect(estimateLoadRoute({ stops: [{ place_id: P1, stop_type: "x" }], truck_id: null, load_id: null } as never)).rejects.toMatchObject({ code: "invalid" });
    await expect(estimateLoadRoute({ stops: stops(P1), truck_id: "nope", load_id: null })).rejects.toMatchObject({ code: "invalid" });
  });

  it("plans loaded and empty miles in the session's room, the truck's last drop leaving out the load", async () => {
    const r = await estimateLoadRoute({ stops: stops(P1, P2), truck_id: TRUCK, load_id: LOAD });
    expect(placesCalls[0][0]).toBe(ROOM);
    expect(optionsCalls).toEqual([[ROOM, LOAD]]);
    expect(routeCalls[0][1]).toBe(ROOM);
    expect(r.legs).toHaveLength(2);
    expect(r.loaded_mi).toBeGreaterThan(0);
    expect(r.empty_mi).toBeGreaterThan(0);
    expect(order).not.toContain("audit");
  });

  it("another room's place id is ignored (a stop without coordinates)", async () => {
    const r = await estimateLoadRoute({ stops: stops(P1, FOREIGN), truck_id: null, load_id: null });
    expect(r).toMatchObject({ loaded_mi: null, empty_mi: null, legs: [] });
  });

  it("no truck asks for no options", async () => {
    await estimateLoadRoute({ stops: stops(P1, P2), truck_id: null, load_id: null });
    expect(optionsCalls).toHaveLength(0);
  });
});
