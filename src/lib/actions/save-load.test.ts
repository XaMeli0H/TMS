// saveLoad, Task 7 fix round 1: a stored window the form showed unchanged keeps
// its instant (the repeated fall-back hour), the truck's last drop leaves out
// the edited load, charges are read in their entered order, and an edit that
// only reorders charges says so in the audit.
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const CUSTOMER = "66666666-6666-4666-8666-666666666666";
const TRUCK = "77777777-7777-4777-8777-777777777777";
const P1 = "88888888-8888-4888-8888-888888888881";
const P2 = "88888888-8888-4888-8888-888888888882";
const S1 = "99999999-9999-4999-8999-999999999991";
const S2 = "99999999-9999-4999-8999-999999999992";
const C1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const C2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const UPDATED = "2026-11-10T12:00:00.123456+00:00";

type Result = { data: unknown; error: null };
let tableResults: Record<string, Result[]> = {};
const orderCalls: [string, string][] = [];
const rpc = vi.fn();
const audit = vi.fn();
const optionsCalls: unknown[][] = [];
let rpcResult: { data: unknown; error: { code: string; message: string; details?: string } | null } | null = null;

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "maybeSingle", "order", "limit", "upsert", "update"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "order") orderCalls.push([table, a[0] as string]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown) => Promise.resolve(tableResults[table]?.shift() ?? { data: null, error: null }).then(ok);
  return b;
}

/** Apple's answer for each leg (route miles, 0044); a fresh 500-mile road leg by default. */
let roadLegImpl: () => Promise<unknown> = async () => ({ miles: 500, line: [[41.52, -88.08], [45.51, -122.67]] });
vi.mock("@/lib/maps/apple-directions", () => ({ roadLegAnswer: () => roadLegImpl() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
const store = vi.fn();
vi.mock("@/lib/documents/storage", () => ({ storeOfficeDocument: (...a: unknown[]) => store(...a) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({ userId: "u1", isPlatformAdmin: false, organization: { id: ROOM }, member: { id: "m1" }, timezone: "America/Chicago" }),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/loads/queries", () => ({
  getLoadFormOptions: async (...a: unknown[]) => {
    optionsCalls.push(a);
    return { drivers: [], trucks: [{ id: TRUCK, unit_number: "1031", holder_name: null, last_drop: { lat: 41.8781, lng: -87.6298 } }], trailers: [], members: [] };
  },
  getPlacesById: async () => [
    { id: P1, name: "Prairie Foods DC", city: "Joliet", state: "IL", zip: null, timezone: "America/Chicago", lat: 41.52, lng: -88.08, is_banned: false },
    { id: P2, name: "Cascade Cold Storage", city: "Portland", state: "OR", zip: null, timezone: "America/Los_Angeles", lat: 45.51, lng: -122.67, is_banned: false },
  ],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult ?? { data: LOAD, error: null };
    },
  }),
}));

const tripSync = vi.fn();
let tripSyncResult: string | undefined;
vi.mock("@/lib/trips/recalc", () => ({
  syncTripCrew: async (...a: unknown[]) => {
    rpc("syncTripCrew", a);
    tripSync(...a);
    return tripSyncResult;
  },
  takeOutOfTrip: async () => ({ ended: false, remaining: [] }),
}));

import { saveLoad } from "./loads";

/** 01:30 CST on 2026-11-01: the second 01:30 of the fall-back night in Chicago. */
const SECOND_0130 = "2026-11-01T07:30:00+00:00";
const storedLoad = { id: LOAD, status: "booked", billing_status: "not_ready", driver_id: null, truck_id: TRUCK, trailer_id: null, delivered_at: null, updated_at: UPDATED, customer_id: CUSTOMER, load_type: "spot", empty_mi: null, loaded_mi: null, loaded_mi_estimated: false, empty_mi_estimated: false };
const storedStops = [
  { id: S1, stop_type: "pickup", place_id: P1, arrived_at: null, departed_at: null, appointment_start: SECOND_0130, appointment_end: null, reference: null, notes: null },
  { id: S2, stop_type: "delivery", place_id: P2, arrived_at: null, departed_at: null, appointment_start: "2026-11-03T16:00:00+00:00", appointment_end: null, reference: null, notes: null },
];
const storedCharges = [
  { id: C1, kind: "linehaul", amount_cents: 250000, description: null },
  { id: C2, kind: "fuel_surcharge", amount_cents: 30000, description: null },
];

function editForm(extra: Record<string, string> = {}) {
  const f = new FormData();
  const fields: Record<string, string> = {
    room_id: ROOM,
    id: LOAD,
    updated_at: UPDATED,
    returnTo: "/loads",
    customer_id: CUSTOMER,
    load_type: "spot",
    truck_id: TRUCK,
    "stops.0.id": S1,
    "stops.0.stop_type": "pickup",
    "stops.0.place_id": P1,
    "stops.0.start_local": "2026-11-01T01:30",
    "stops.0.notes": "",
    "stops.1.id": S2,
    "stops.1.stop_type": "delivery",
    "stops.1.place_id": P2,
    "stops.1.start_local": "2026-11-03T08:00",
    "charges.0.id": C1,
    "charges.0.kind": "linehaul",
    "charges.0.amount": "2,500.00",
    "charges.1.id": C2,
    "charges.1.kind": "fuel_surcharge",
    "charges.1.amount": "300.00",
    ...extra,
  };
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  tableResults = { loads: [{ data: storedLoad, error: null }], load_stops: [{ data: storedStops, error: null }], load_charges: [{ data: storedCharges, error: null }], load_list: [] };
  orderCalls.length = 0;
  optionsCalls.length = 0;
  rpc.mockClear();
  audit.mockClear();
  rpcResult = null;
  store.mockReset();
  store.mockResolvedValue({ id: "doc-1" });
  roadLegImpl = async () => ({ miles: 500, line: [[41.52, -88.08], [45.51, -122.67]] });
});

const savedStops = () => (rpc.mock.calls.find(([n]) => n === "save_load")![1] as { p_stops: { appointment_start: string }[] }).p_stops;
const savedLoad = () => (rpc.mock.calls.find(([n]) => n === "save_load")![1] as { p_load: Record<string, unknown> }).p_load;

describe("saveLoad, fix round 1", () => {
  it("ruling 6: an edit that changes only a note keeps a window stored in the repeated fall-back hour", async () => {
    await expect(saveLoad({}, editForm({ "stops.0.notes": "Gate 4" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(Date.parse(savedStops()[0].appointment_start)).toBe(Date.parse(SECOND_0130));
    expect(audit.mock.calls[0][0].payload.changes.stops).toBeDefined(); // the note changed
  });

  it("ruling 6: a window typed anew, or at a new place, is converted from the text", async () => {
    await expect(saveLoad({}, editForm({ "stops.0.start_local": "2026-11-01T01:45" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(Date.parse(savedStops()[0].appointment_start)).toBe(Date.parse("2026-11-01T06:45:00Z")); // the earlier 01:45 (CDT)
    tableResults = { loads: [{ data: storedLoad, error: null }], load_stops: [{ data: storedStops, error: null }], load_charges: [{ data: storedCharges, error: null }] };
    rpc.mockClear();
    await expect(saveLoad({}, editForm({ "stops.0.place_id": P2, "stops.0.start_local": "2026-11-01T01:30" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(Date.parse(savedStops()[0].appointment_start)).toBe(Date.parse("2026-11-01T08:30:00Z")); // 01:30 Pacific
  });

  it("A1, addition 2: an edit that changes nothing saves and writes no audit row", async () => {
    // Untouched miles are recomputed on save (0044); stored miles equal to the road estimate are no change.
    tableResults.loads = [{ data: { ...storedLoad, loaded_mi: 500, loaded_mi_estimated: true, empty_mi: 500, empty_mi_estimated: true }, error: null }];
    await expect(saveLoad({}, editForm())).rejects.toThrow("NEXT_REDIRECT");
    expect(rpc.mock.calls.some(([n]) => n === "save_load")).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  });

  it("ruling 2: on an edit the truck's last drop leaves out the edited load", async () => {
    await expect(saveLoad({}, editForm({ empty_mi: "12", empty_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(optionsCalls).toEqual([[ROOM, LOAD]]);
  });

  it("ruling 5: charges are read in their entered order; an edit that only reorders them says so in the audit", async () => {
    await expect(
      saveLoad({}, editForm({ "charges.0.id": C2, "charges.0.kind": "fuel_surcharge", "charges.0.amount": "300.00", "charges.1.id": C1, "charges.1.kind": "linehaul", "charges.1.amount": "2,500.00" })),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(orderCalls.filter(([t]) => t === "load_charges")).toEqual([["load_charges", "sequence"]]);
    // Fix round 2 (ruling 2): `changes` holds {from, to} pairs only; a reorder is a flag beside it.
    expect(audit.mock.calls[0][0].payload.changes.charges).toBeUndefined();
    expect(audit.mock.calls[0][0].payload.charges_reordered).toBe(true);
  });
});

describe("saveLoad, team loads (Task 2)", () => {
  const D1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const D2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  it("the co-driver reaches the save_load payload", async () => {
    await expect(saveLoad({}, editForm({ driver_id: D1, co_driver_id: D2 }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ driver_id: D1, co_driver_id: D2 });
  });
  it("the same driver twice is refused before the database", async () => {
    const r = await saveLoad({}, editForm({ driver_id: D1, co_driver_id: D1 }));
    expect(r.fieldErrors).toMatchObject({ co_driver_id: "co_driver_same" });
    expect(rpc.mock.calls.some(([n]) => n === "save_load")).toBe(false);
  });
  it.each(["driver_not_active", "driver_cdl_expired"])("%s with DETAIL co_driver_id lands on the co-driver field", async (code) => {
    rpcResult = { data: null, error: { code: "P0001", message: code, details: "co_driver_id" } };
    const r = await saveLoad({}, editForm({ driver_id: D1, co_driver_id: D2 }));
    expect(r.fieldErrors).toEqual({ co_driver_id: code });
  });
});

describe("saveLoad, route miles (0044)", () => {
  const fresh = () => {
    tableResults = { loads: [{ data: storedLoad, error: null }], load_stops: [{ data: storedStops, error: null }], load_charges: [{ data: storedCharges, error: null }] };
    rpc.mockClear();
  };

  it("stores road miles for untouched fields", async () => {
    await expect(saveLoad({}, editForm({ loaded_mi: "1", loaded_mi_touched: "", empty_mi: "", empty_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 500, loaded_mi_estimated: true, empty_mi: 500, empty_mi_estimated: true });
  });

  it("keeps typed miles", async () => {
    await expect(saveLoad({}, editForm({ loaded_mi: "2100", loaded_mi_touched: "1", empty_mi: "12", empty_mi_touched: "1" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 2100, loaded_mi_estimated: false, empty_mi: 12, empty_mi_estimated: false });
    expect(optionsCalls).toHaveLength(0);
    fresh();
    // A post without the flags (no script) counts a value as typed.
    await expect(saveLoad({}, editForm({ loaded_mi: "2100" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 2100, loaded_mi_estimated: false });
  });

  it("keeps stored miles on a delivered load, and once billing has started", async () => {
    const stored = { ...storedLoad, status: "delivered", loaded_mi: 1234.5, loaded_mi_estimated: true, empty_mi: 55, empty_mi_estimated: false };
    tableResults = { loads: [{ data: stored, error: null }], load_stops: [{ data: storedStops, error: null }], load_charges: [{ data: storedCharges, error: null }] };
    await expect(saveLoad({}, editForm({ loaded_mi: "", loaded_mi_touched: "", empty_mi: "", empty_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 1234.5, loaded_mi_estimated: true, empty_mi: 55, empty_mi_estimated: false });
    fresh();
    tableResults.loads = [{ data: { ...storedLoad, billing_status: "ready_to_bill", loaded_mi: 1234.5, loaded_mi_estimated: true }, error: null }];
    await expect(saveLoad({}, editForm({ loaded_mi: "", loaded_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 1234.5, loaded_mi_estimated: true });
  });

  it("a delivered load takes typed miles; only untouched ones keep the stored value (final review 1)", async () => {
    const stored = { ...storedLoad, status: "delivered", loaded_mi: 1240, loaded_mi_estimated: true, empty_mi: 55, empty_mi_estimated: true };
    tableResults = { loads: [{ data: stored, error: null }], load_stops: [{ data: storedStops, error: null }], load_charges: [{ data: storedCharges, error: null }] };
    await expect(saveLoad({}, editForm({ loaded_mi: "1300", loaded_mi_touched: "1", empty_mi: "", empty_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 1300, loaded_mi_estimated: false, empty_mi: 55, empty_mi_estimated: true });
  });

  it("saves with fallback legs when Apple times out", async () => {
    roadLegImpl = () => new Promise(() => {});
    const t0 = Date.now();
    await expect(saveLoad({}, editForm({ loaded_mi: "", loaded_mi_touched: "", empty_mi: "", empty_mi_touched: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(Date.now() - t0).toBeLessThan(3000);
    const l = savedLoad();
    expect(l.loaded_mi_estimated).toBe(true);
    expect(l.loaded_mi).not.toBe(500); // the straight estimate
    expect(Number(l.loaded_mi)).toBeGreaterThan(0);
  });
});

describe("saveLoad, the rate confirmation file (Task 8)", () => {
  const pdf = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "rc-1234.pdf", { type: "application/pdf" });
  const newForm = (file: File | null) => {
    const f = editForm();
    f.delete("id");
    f.delete("updated_at");
    f.delete("stops.0.id");
    f.delete("stops.1.id");
    f.delete("charges.0.id");
    f.delete("charges.1.id");
    if (file) f.set("rate_con_file", file);
    return f;
  };
  const fresh = () => {
    tableResults = { load_list: [{ data: { load_number: "L-1" }, error: null }] };
  };

  it("a new load attaches the file as a rate confirmation after save_load and audits the document", async () => {
    fresh();
    const err = await saveLoad({}, newForm(pdf())).catch((e: Error) => e);
    expect(String(err)).toContain("NEXT_REDIRECT");
    expect(String(err)).not.toContain("notice=");
    expect(store).toHaveBeenCalledTimes(1);
    const [org, user, loadId, kind, file] = store.mock.calls[0];
    expect([org, user, loadId, kind, (file as File).name]).toEqual([ROOM, "u1", LOAD, "rate_confirmation", "rc-1234.pdf"]);
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(store.mock.invocationCallOrder[0]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "load_document", entityId: "doc-1", action: "create", payload: { load_id: LOAD, kind: "rate_confirmation", source: "rate_con" } }));
  });

  it("a failed attach keeps the load saved and says so in the redirect", async () => {
    fresh();
    store.mockResolvedValue({ error: "upload_failed" });
    const err = await saveLoad({}, newForm(pdf())).catch((e: Error) => e);
    expect(String(err)).toContain("notice=rate_con_not_attached");
    expect(String(err)).toContain(`id=${LOAD}`);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "load", action: "create" }));
  });

  it("a load without a file attaches nothing", async () => {
    fresh();
    await expect(saveLoad({}, newForm(null))).rejects.toThrow("NEXT_REDIRECT");
    expect(store).not.toHaveBeenCalled();
  });

  it("an edit ignores the field", async () => {
    const f = editForm({ loaded_mi: "2100" });
    f.set("rate_con_file", pdf());
    await expect(saveLoad({}, f)).rejects.toThrow("NEXT_REDIRECT");
    expect(store).not.toHaveBeenCalled();
  });
});

describe("saveLoad of a trip load (0046)", () => {
  const TRIP = "22222222-2222-4222-8222-222222222222";
  const tripLoad = { ...storedLoad, trip_id: TRIP, loaded_mi: 321, empty_mi: 12, loaded_mi_estimated: true, empty_mi_estimated: true };

  it("keeps the stored miles, not the posted ones, and recalculates the trip after save_load", async () => {
    tableResults.loads = [{ data: tripLoad, error: null }];
    tripSync.mockClear();
    await expect(saveLoad({}, editForm({ loaded_mi: "999", loaded_mi_touched: "1", empty_mi: "5", empty_mi_touched: "1" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(savedLoad()).toMatchObject({ loaded_mi: 321, empty_mi: 12, loaded_mi_estimated: true, empty_mi_estimated: true });
    const names = rpc.mock.calls.map(([n]) => n);
    expect(names.indexOf("save_load")).toBeLessThan(names.indexOf("syncTripCrew"));
    expect(tripSync).toHaveBeenCalledWith(expect.anything(), ROOM, TRIP, { driver_id: null, co_driver_id: null, truck_id: TRUCK, trailer_id: null }, { crew: false, stops: false });
  });

  it("a new crew is copied to the trip", async () => {
    tableResults.loads = [{ data: { ...tripLoad, truck_id: null }, error: null }];
    tripSync.mockClear();
    await expect(saveLoad({}, editForm())).rejects.toThrow("NEXT_REDIRECT");
    expect(tripSync.mock.calls[0][4]).toEqual({ crew: true, stops: false });
  });

  it("a delivered load's new crew stays its own", async () => {
    tableResults.loads = [{ data: { ...tripLoad, truck_id: null, status: "delivered" }, error: null }];
    tripSync.mockClear();
    await expect(saveLoad({}, editForm())).rejects.toThrow("NEXT_REDIRECT");
    expect(tripSync.mock.calls[0][4]).toEqual({ crew: false, stops: false });
  });

  it("a stop at another place asks for new trip miles", async () => {
    tableResults.loads = [{ data: tripLoad, error: null }];
    tripSync.mockClear();
    await expect(saveLoad({}, editForm({ "stops.1.place_id": P1 }))).rejects.toThrow("NEXT_REDIRECT");
    expect(tripSync.mock.calls[0][4]).toEqual({ crew: false, stops: true });
  });

  it("says on the card that the trip did not get the crew", async () => {
    tableResults.loads = [{ data: { ...tripLoad, truck_id: null }, error: null }];
    tripSyncResult = "trip_crew_not_copied";
    try {
      await expect(saveLoad({}, editForm())).rejects.toThrow("notice=trip_crew_not_copied");
    } finally {
      tripSyncResult = undefined;
    }
  });
});
