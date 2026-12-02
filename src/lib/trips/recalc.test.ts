// syncTripCrew after a save of a trip load (final review, I4 and I5): what it
// recalculates, what it keeps, and what it reports.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TripDetail } from "./queries";

vi.mock("server-only", () => ({}));
let detail: TripDetail | null = null;
vi.mock("./queries", () => ({ getTrip: async () => detail }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async () => undefined }));
vi.mock("@/lib/loads/queries", () => ({ getLoadFormOptions: async () => ({ trucks: [] }) }));
vi.mock("@/lib/loads/route-server", () => ({
  routeFor: async (_s: unknown, _o: unknown, stops: unknown[]) => stops.slice(1).map((_, i) => ({ from: i, to: i + 1, miles: 50, empty: false, estimated: false, line: [] })),
}));

import { syncTripCrew } from "./recalc";

const CREW = { driver_id: "d1", co_driver_id: null, truck_id: "t1", trailer_id: null };
const load = (id: string, o: Record<string, unknown> = {}) => ({ id, load_number: id, frozen: false, loaded_mi: 400, empty_mi: 10, loaded_mi_estimated: true, empty_mi_estimated: true, total_cents: 0, linehaul_cents: 0, fuel_surcharge_cents: 0, ...o });
const stop = (stop_id: string, load_id: string, sequence: number, stop_type: "pickup" | "delivery") => ({ stop_id, load_id, sequence, stop_type, appointment_start: "2026-12-01T08:00:00Z", departed: false, lat: 41, lng: -88, name: stop_id });
const trip = (a = {}, b = {}) =>
  ({
    trip: { id: "T", trip_number: "T-1", notes: null, updated_at: "v1" },
    loads: [load("A", a), load("B", b)],
    stops: [stop("a1", "A", 1, "pickup"), stop("a2", "A", 2, "delivery"), stop("b1", "B", 1, "pickup"), stop("b2", "B", 2, "delivery")],
    order: ["a1", "a2", "b1", "b2"],
  }) as unknown as TripDetail;

function db(errors: Record<string, string> = {}) {
  const calls: [string, Record<string, unknown>][] = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    if (errors[name]) return { data: null, error: { code: "P0001", message: errors[name] } };
    return { data: name === "assign_trip_crew" ? [] : name === "save_trip_plan" ? "v2" : null, error: null };
  };
  return { client: { rpc } as unknown as SupabaseClient, calls, saved: () => calls.find(([n]) => n === "save_trip_plan")?.[1].p_miles as Record<string, unknown>[] | undefined };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  detail = trip();
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

describe("syncTripCrew", () => {
  it("writes nothing when neither the crew nor a stop changed", async () => {
    const d = db();
    expect(await syncTripCrew(d.client, "org", "T", CREW, { crew: false, stops: false })).toBeUndefined();
    expect(d.calls).toEqual([]);
  });

  it("recalculates when a stop changed, typed miles too", async () => {
    detail = trip({ loaded_mi_estimated: false }, { loaded_mi_estimated: false });
    const d = db();
    expect(await syncTripCrew(d.client, "org", "T", CREW, { crew: false, stops: true })).toBeUndefined();
    expect(d.saved()![0]).toMatchObject({ load_id: "A", loaded_mi: 50, loaded_mi_estimated: true });
  });

  it("keeps typed miles when only the crew changed, and recomputes the estimated ones", async () => {
    detail = trip({ loaded_mi_estimated: false }, { loaded_mi: 300, loaded_mi_estimated: false });
    const d = db();
    expect(await syncTripCrew(d.client, "org", "T", CREW, { crew: true, stops: false })).toBeUndefined();
    expect(d.saved()).toEqual([
      { load_id: "A", loaded_mi: 400, loaded_mi_estimated: false, empty_mi: 0, empty_mi_estimated: true },
      { load_id: "B", loaded_mi: 300, loaded_mi_estimated: false, empty_mi: 50, empty_mi_estimated: true },
    ]);
  });

  it("reports a crew that was not copied", async () => {
    const d = db({ assign_trip_crew: "driver_inactive" });
    expect(await syncTripCrew(d.client, "org", "T", CREW, { crew: true, stops: false })).toBe("trip_crew_not_copied");
  });

  it("reports miles that were not updated", async () => {
    const d = db({ save_trip_plan: "stale_record" });
    expect(await syncTripCrew(d.client, "org", "T", CREW, { crew: false, stops: true })).toBe("trip_miles_not_updated");
  });
});
