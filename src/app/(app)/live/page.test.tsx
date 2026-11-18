// Polish A, fix round 1 (ruling 5): /live keeps throwing on a failed telematics
// read; its data is the screen's purpose, so it must not degrade silently like
// the /loads card does (pinned in src/app/(app)/loads/page.test.tsx).
import { isValidElement, type ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { LiveScreen } from "@/components/live/live-screen";
import { LoadCard } from "@/components/loads/load-card";
import { LoadNotFound } from "@/components/loads/load-not-found";
import { getLoadDetail } from "@/lib/loads/queries";
import { enRouteDetail } from "@/lib/loads/form-model.fixtures";

let failTables: string[] = [];

let enabledModules = ["loads", "dispatch", "accounting"];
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
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/loads/queries", () => ({ getLoadDetail: vi.fn(async () => enRouteDetail), getLoadFormOptions: vi.fn(), getPlacesById: vi.fn(async () => []) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "neq", "is", "gte", "lt", "order", "range"]) b[m] = () => b;
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(failTables.includes(table) ? { data: null, error: { message: "telematics down" } } : { data: [], error: null }).then(ok, bad);
      return b;
    },
  }),
}));
vi.mock("maplibre-gl", () => ({}));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("@/lib/actions/loads", () => ({ advanceLoad: vi.fn(), stepBackLoad: vi.fn(), cancelLoad: vi.fn(), assignLoad: vi.fn(), setLoadBillingStatus: vi.fn(), saveLoad: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/live", useSearchParams: () => new URLSearchParams() }));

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
