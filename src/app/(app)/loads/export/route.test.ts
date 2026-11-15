// The loads export takes the tabs the page offers (A1 fix round 1, ruling 3):
// no "Needs billing" while the room's Accounting module is off.
let enabled = ["loads", "accounting"];
const exported = vi.fn();
vi.mock("@/lib/auth/guards", () => ({ requireModule: async () => ({ organization: { id: "org", enabled_modules: enabled }, isPlatformAdmin: false, member: null }) }));
vi.mock("@/lib/loads/queries", () => ({ loadFilters: async () => ({}) }));
vi.mock("@/lib/dispatch/live-queries", () => ({ gridEstimates: async () => new Map() }));
vi.mock("@/components/loads/eta-column", () => ({ etaExtension: () => ({}) }));
vi.mock("@/components/loads/load-columns", () => ({ loadColumns: () => [] }));
vi.mock("@/lib/masterdata/export", () => ({ csvExportResponse: (o: unknown) => (exported(o), new Response("")) }));

import { GET } from "./route";

const tabsOf = () => Object.keys((exported.mock.calls.at(-1)![0] as { spec: { tabs: Record<string, unknown> } }).spec.tabs);

describe("GET /loads/export", () => {
  it("offers the same tabs as the page: Needs billing only while Accounting is on", async () => {
    await GET(new Request("http://localhost/loads/export?tab=needs_billing"));
    expect(tabsOf()).toContain("needs_billing");
    enabled = ["loads"];
    await GET(new Request("http://localhost/loads/export?tab=needs_billing"));
    expect(tabsOf()).toEqual(["active", "booked", "delivered", "all", "cancelled"]);
  });
});
