// Polish A, fix round 1 (ruling 5): /live keeps throwing on a failed telematics
// read; its data is the screen's purpose, so it must not degrade silently like
// the /loads card does (pinned in src/app/(app)/loads/page.test.tsx).
import { enRouteDetail } from "@/lib/loads/form-model.fixtures";

let failTables: string[] = [];

vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async () => ({ organization: { id: "ORG" }, timezone: "America/Chicago", userId: "u1", isPlatformAdmin: false, member: { id: "m1" } })),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/loads/queries", () => ({ getLoadDetail: vi.fn(async () => enRouteDetail), getLoadFormOptions: vi.fn(), getPlacesById: vi.fn(async () => []) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "neq", "gte", "lt", "order", "range"]) b[m] = () => b;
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
