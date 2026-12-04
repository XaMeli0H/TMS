// Polish A, item 10: on /loads a failed telematics read gives the open card
// without its live additions (logged on the server); the card and its actions
// still render. /live keeps throwing (pinned in live-queries.test.ts).
import { render, screen } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { enRouteDetail } from "@/lib/loads/form-model.fixtures";

vi.mock("@/components/loads/load-card-extras", () => ({ loadCardExtras: async () => ({ companyFiles: null, comments: null }) }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async () => ({ organization: { id: "ORG", enabled_modules: ["loads", "accounting"] }, timezone: "America/Chicago", displayTimezone: "America/Chicago", userId: "u1", isPlatformAdmin: false, member: { id: "m1" } })),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/loads/queries", () => ({
  getLoadDetail: vi.fn(async () => enRouteDetail),
  loadFilters: vi.fn(async () => []),
  getLoadFormOptions: vi.fn(),
  getPlacesById: vi.fn(async () => []),
  getPickerStock: vi.fn(async () => ({ customers: true, places: true })),
}));
vi.mock("@/lib/masterdata/run-list", () => ({ runList: vi.fn(async () => ({ rows: [], total: 0, page: 1 })), tabCounts: vi.fn(async () => ({})) }));
vi.mock("@/lib/grid/prefs", async (orig) => ({ ...(await orig<typeof import("@/lib/grid/prefs")>()), loadTablePrefs: vi.fn(async () => null), loadTableSettings: vi.fn(async () => ({ pageSize: 50, showTrailers: true })) }));
vi.mock("@/lib/loads/totals", () => ({ loadListTotals: vi.fn() }));
// Dispatchers Task 6: the "Change dispatcher" picker's options (not what this test is about).
vi.mock("@/lib/dispatchers/queries", () => ({ listDispatcherOptions: vi.fn(async () => []) }));
// Every telematics read of the card fails.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "range"]) b[m] = () => b;
    b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "telematics down" } }).then(ok, bad);
    return { from: () => b };
  },
}));
vi.mock("@/lib/actions/loads", () => ({ advanceLoad: vi.fn(), stepBackLoad: vi.fn(), cancelLoad: vi.fn(), assignLoad: vi.fn(), setLoadBillingStatus: vi.fn(), saveLoad: vi.fn() }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/loads", useSearchParams: () => new URLSearchParams() }));

// 0047: the profit read has its own tests (lib/profit).
vi.mock("@/lib/profit/queries", () => ({ getLoadProfit: vi.fn(async () => null) }));

import { LoadCard } from "@/components/loads/load-card";
import LoadsPage from "./page";

function find(node: ReactNode, type: unknown): ReactElement | null {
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

describe("LoadsPage: the open card when the telematics reads fail", () => {
  it("renders the card without its live additions, logged; the page does not throw", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const page = await LoadsPage({ searchParams: Promise.resolve({ id: enRouteDetail.load.id }) });
    const card = find(page, LoadCard);
    expect(card).not.toBeNull();
    expect((card!.props as { slots?: unknown }).slots).toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("card live info skipped"), expect.anything());
    log.mockRestore();
    render(card!);
    expect(screen.getByRole("heading", { name: new RegExp(enRouteDetail.load.load_number) })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Cancel load" })).toBeInTheDocument();
  });
});
