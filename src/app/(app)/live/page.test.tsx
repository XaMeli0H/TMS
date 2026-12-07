// Polish A, fix round 1 (ruling 5): /live keeps throwing on a failed telematics
// read; its data is the screen's purpose, so it must not degrade silently like
// the /loads card does (pinned in src/app/(app)/loads/page.test.tsx).
import { isValidElement, type ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { LiveScreen } from "@/components/live/live-screen";
import { LoadCard } from "@/components/loads/load-card";
import { LoadNotFound } from "@/components/loads/load-not-found";
import { UnitCard } from "@/components/live/unit-card";
import { getLoadDetail } from "@/lib/loads/queries";
import { enRouteDetail } from "@/lib/loads/form-model.fixtures";

let failTables: string[] = [];
/** Rows a table returns (none by default); a `.maybeSingle()` read gets its first row or null. */
let tableRows: Record<string, unknown[]> = {};

let enabledModules = ["loads", "dispatch", "accounting"];
vi.mock("@/components/loads/load-card-extras", () => ({ loadCardExtras: async () => ({ companyFiles: null, comments: null }) }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async () => ({
    organization: { id: "ORG", enabled_modules: enabledModules },
    timezone: "America/Chicago",
    displayTimezone: "America/Chicago",
    userId: "u1",
    isPlatformAdmin: false,
    member: { id: "m1", is_owner: false, is_active: true, module_access: { loads: "edit", dispatch: "view", accounting: "edit" } },
  })),
}));
/** Whether the member may view Places (zones are read only for those who may). */
let placesView = true;
/** Every table the page read, in order. */
let reads: string[] = [];
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, module: string, level: string) => (module === "places" && level === "view" ? placesView : true) }));
vi.mock("@/lib/loads/queries", () => ({ getLoadDetail: vi.fn(async () => enRouteDetail), getLoadFormOptions: vi.fn(), getPlacesById: vi.fn(async () => []) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      reads.push(table);
      const b: Record<string, unknown> = {};
      let single = false;
      for (const m of ["select", "eq", "in", "neq", "is", "gte", "lt", "order", "range", "limit", "not"]) b[m] = () => b;
      b.maybeSingle = () => {
        single = true;
        return b;
      };
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const rows = tableRows[table] ?? [];
        return Promise.resolve(failTables.includes(table) ? { data: null, error: { message: "telematics down" } } : { data: single ? (rows[0] ?? null) : rows, error: null }).then(ok, bad);
      };
      return b;
    },
  }),
}));
vi.mock("maplibre-gl", () => ({}));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("@/lib/actions/loads", () => ({ advanceLoad: vi.fn(), stepBackLoad: vi.fn(), cancelLoad: vi.fn(), assignLoad: vi.fn(), setLoadBillingStatus: vi.fn(), saveLoad: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/live", useSearchParams: () => new URLSearchParams() }));

// 0047: the profit read has its own tests (lib/profit).
vi.mock("@/lib/profit/queries", () => ({ getLoadProfit: vi.fn(async () => null) }));

import LivePage from "./page";

const open = () => LivePage({ searchParams: Promise.resolve({ id: enRouteDetail.load.id }) });

describe("LivePage on a failed telematics read", () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    failTables = [];
    log.mockRestore();
  });

  it("renders when every read succeeds (the mocks are sound)", async () => {
    await expect(open()).resolves.toBeTruthy();
  });

  it("throws when the open card's position or hours read fails (no silent degrade)", async () => {
    failTables = ["truck_positions"];
    await expect(open()).rejects.toThrow("position read failed");
    failTables = ["driver_hos"];
    await expect(open()).rejects.toThrow("hours read failed");
  });

  it("throws when the live trucks read fails", async () => {
    failTables = ["live_truck_list"];
    await expect(open()).rejects.toThrow("live trucks read failed");
  });
});

/** The first element of `type` anywhere in a rendered tree's props. */
function find(node: ReactNode, type: unknown): React.ReactElement | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, type);
      if (f) return f;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  const p = node.props as Record<string, unknown>;
  for (const k of Object.keys(p)) {
    const f = find(p[k] as ReactNode, type);
    if (f) return f;
  }
  return null;
}

// Integration of fix wave W2 (C-I1): /live hands the card the same "billing is switched off" input as /loads.
describe("LivePage: the card's billing switch", () => {
  afterEach(() => {
    enabledModules = ["loads", "dispatch", "accounting"];
  });

  it("with Accounting off, a would-be biller's card is told billing is switched off", async () => {
    enabledModules = ["loads", "dispatch"];
    const card = find(await open(), LoadCard);
    expect(card).not.toBeNull();
    expect((card!.props as { can: { billingOff?: boolean } }).can.billingOff).toBe(true);
  });

  it("with Accounting on, it is not", async () => {
    const card = find(await open(), LoadCard);
    expect((card!.props as { can: { billingOff?: boolean } }).can.billingOff).toBe(false);
  });
});

// Stream P, P-2: a selected id that names no load of this room shows the /loads sentence, with a Close that keeps the map's parameters.
describe("LivePage: a selected load that cannot be shown", () => {
  afterEach(() => {
    vi.mocked(getLoadDetail).mockImplementation(async () => enRouteDetail);
  });

  for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
    it(`says the load was not found for ${id}`, async () => {
      vi.mocked(getLoadDetail).mockImplementation(async () => null);
      const tree = await LivePage({ searchParams: Promise.resolve({ layer: "loads", id, edit: "1" }) });
      const missing = find(tree, LoadNotFound);
      expect(missing).not.toBeNull();
      render(missing!);
      const panel = screen.getByRole("complementary", { name: "Load not found" });
      expect(panel).toHaveTextContent("This load was not found. It may have been removed, or it belongs to another company.");
      expect(panel).not.toHaveTextContent("This record no longer exists.");
      expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/live?layer=loads");
    });
  }
});

describe("LivePage: ?layer=", () => {
  const layerOf = async (layer?: string) => {
    const screenEl = find(await LivePage({ searchParams: Promise.resolve(layer === undefined ? {} : { layer, truck: "T1" }) }), LiveScreen);
    return (screenEl!.props as { layer: string; selectedTruckId: string | null }).layer;
  };

  // This room has no active loads, so the page opens on All trucks (defaultLiveLayer); a named layer always wins.
  it("selects the named layer; without one (or with an unknown one) a room without active loads opens on All trucks", async () => {
    expect(await layerOf("all")).toBe("all");
    expect(await layerOf("free")).toBe("free");
    expect(await layerOf("loads")).toBe("loads");
    expect(await layerOf("bogus")).toBe("all");
    expect(await layerOf()).toBe("all");
  });

  it("ignores a ?truck= that the room's list does not have", async () => {
    const screenEl = find(await LivePage({ searchParams: Promise.resolve({ layer: "all", truck: "T1" }) }), LiveScreen);
    expect((screenEl!.props as { selectedTruckId: string | null }).selectedTruckId).toBeNull();
  });
});

// Apple Maps: the screen is told whether the server has Apple credentials; without them (as here and in e2e) the MapLibre map is drawn.
describe("LivePage: Apple Maps", () => {
  const KEYS = ["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY"] as const;
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("passes appleMaps=false when the Apple variables are not set", async () => {
    for (const k of KEYS) delete process.env[k];
    const screenEl = find(await LivePage({ searchParams: Promise.resolve({}) }), LiveScreen);
    expect((screenEl!.props as { appleMaps?: boolean }).appleMaps).toBe(false);
  });
});

// The unit card (spec 2026-11-29, phase A): a truck chosen on a truck layer opens it in the card slot; an open load keeps the slot.
describe("LivePage: the unit card", () => {
  const T1 = {
    truck_id: "T1",
    organization_id: "ORG",
    unit_number: "1041",
    plate_number: "P1041TM",
    truck_status: "active",
    driver_id: "D1",
    driver_name: "Marcus Hill",
    active_load_id: null,
    is_free: true,
    lat: 41.52,
    lng: -88.08,
    heading_deg: 90,
    speed_mph: 0,
    located_at: "2026-11-16T19:55:00Z",
    location_label: "Joliet, IL",
    duty_status: null,
    drive_remaining_min: null,
    shift_remaining_min: null,
    cycle_remaining_min: null,
    hos_captured_at: null,
  };
  beforeEach(() => {
    tableRows = { live_truck_list: [T1], trucks: [{ id: "T1", make: "Freightliner", model: "Cascadia", year: 2022, plate_state: "IL" }] };
  });
  afterEach(() => {
    tableRows = {};
  });

  it("opens for ?truck= on a truck layer, with the room's rights and a Close that clears the truck", async () => {
    const tree = await LivePage({ searchParams: Promise.resolve({ layer: "all", truck: "T1", map: "satellite" }) });
    const card = find(tree, UnitCard);
    expect(card).not.toBeNull();
    const props = card!.props as { closeHref: string; can: Record<string, boolean>; extras: { truck: unknown }; loadHrefFor: (id: string) => string };
    expect(props.closeHref).toBe("/live?layer=all&map=satellite");
    expect(props.can).toEqual({ trucks: true, drivers: true, trailers: true, placesEdit: true, maintenanceEdit: true, dispatchEdit: true });
    expect(props.extras.truck).toEqual({ id: "T1", make: "Freightliner", model: "Cascadia", year: 2022, plate_state: "IL" });
    expect(props.loadHrefFor("L9")).toBe("/live?layer=all&truck=T1&map=satellite&id=L9");
    expect((find(tree, LiveScreen)!.props as { selectedTruckId: string | null }).selectedTruckId).toBe("T1");
  });

  it("an open load (?id=) keeps the slot: the load card, no unit card", async () => {
    const tree = await LivePage({ searchParams: Promise.resolve({ layer: "all", truck: "T1", id: enRouteDetail.load.id }) });
    expect(find(tree, LoadCard)).not.toBeNull();
    expect(find(tree, UnitCard)).toBeNull();
  });

  it("not on the Loads layer, nor for a truck the room's list does not have", async () => {
    expect(find(await LivePage({ searchParams: Promise.resolve({ layer: "loads", truck: "T1" }) }), UnitCard)).toBeNull();
    expect(find(await LivePage({ searchParams: Promise.resolve({ layer: "all", truck: "T2" }) }), UnitCard)).toBeNull();
  });
});

// Zones (spec 2026-11-30): read for members with Places view, in parallel with the live data; trucks inside one are named on the map and in the list.
describe("LivePage: zones", () => {
  const T1 = {
    truck_id: "T1",
    organization_id: "ORG",
    unit_number: "1041",
    plate_number: null,
    truck_status: "active",
    driver_id: null,
    driver_name: null,
    active_load_id: null,
    is_free: true,
    lat: 41.52,
    lng: -88.08,
    heading_deg: 90,
    speed_mph: 0,
    located_at: "2026-11-16T19:55:00Z",
    location_label: "Joliet, IL",
    duty_status: null,
    drive_remaining_min: null,
    shift_remaining_min: null,
    cycle_remaining_min: null,
    hos_captured_at: null,
  };
  const yard = { id: "Z1", name: "Yard #1", zone_kind: "yard", lat: 41.52, lng: -88.08, geofence_radius_m: 300 };
  type ScreenProps = { zones: { id: string }[]; truckZones: Record<string, { name: string }>; model: { markers: { label: string; hover: string }[] } };
  const screenProps = async () => (find(await LivePage({ searchParams: Promise.resolve({ layer: "all" }) }), LiveScreen)!.props as unknown as ScreenProps);
  beforeEach(() => {
    reads = [];
    tableRows = { live_truck_list: [T1], places: [yard] };
  });
  afterEach(() => {
    placesView = true;
    tableRows = {};
  });

  it("the unit card gets the selected truck's zone, null without one", async () => {
    const card = async (truck: string) => find(await LivePage({ searchParams: Promise.resolve({ layer: "all", truck }) }), UnitCard)!.props as { zone: { name: string } | null };
    expect((await card("T1")).zone?.name).toBe("Yard #1");
    tableRows = { live_truck_list: [T1], places: [] };
    expect((await card("T1")).zone).toBeNull();
  });

  it("with Places view: reads places once and hands the screen the zones, the trucks' zones and zone-named markers", async () => {
    const p = await screenProps();
    expect(reads.filter((t) => t === "places")).toHaveLength(1);
    expect(p.zones.map((z) => z.id)).toEqual(["Z1"]);
    expect(p.truckZones.T1.name).toBe("Yard #1");
    expect(p.model.markers[0].label.endsWith(" · In Yard #1")).toBe(true);
    expect(p.model.markers[0].hover.endsWith(" · In Yard #1")).toBe(true);
  });

  it("without Places view: no places read, no zones, markers as they were", async () => {
    placesView = false;
    const p = await screenProps();
    expect(reads).not.toContain("places");
    expect(p.zones).toEqual([]);
    expect(p.truckZones).toEqual({});
    expect(p.model.markers[0].label).not.toContain("In Yard");
  });

  it("a failed places read throws like the other live reads, with a log line", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    failTables = ["places"];
    try {
      await expect(screenProps()).rejects.toThrow("zones read failed");
      expect(log).toHaveBeenCalledWith("[live] zones read failed:", expect.any(String));
    } finally {
      failTables = [];
      log.mockRestore();
    }
  });
});
