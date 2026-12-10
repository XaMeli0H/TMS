import { render, screen, within } from "@testing-library/react";
import type { DetailCtx } from "@/components/masterdata/master-list-page";

vi.mock("server-only", () => ({}));
const prefsMock = vi.hoisted(() => ({ prefs: null as null | { order: string[]; hidden: string[]; widths: Record<string, number> } }));
vi.mock("@/lib/grid/prefs", () => ({ loadTablePrefs: async () => prefsMock.prefs, loadTableSettings: async () => ({ pageSize: 50, collapsed: [] }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTablePrefs: vi.fn(), saveTableSettings: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/trailers", () => ({ setTrailerArchived: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({})) }));
let placesView = true;
const accessMock = vi.hoisted(() => ({ allow: new Set<string>() }));
vi.mock("@/lib/auth/module-access", () => ({
  hasModuleAccess: (_s: unknown, m: string, l: string) => (m === "places" ? placesView : accessMock.allow.has(`${m}:${l}`)),
}));
vi.mock("@/lib/fleet/queries", () => ({ roomFleetPickOptions: vi.fn() }));
vi.mock("@/components/files/files-section", () => ({ FilesSection: () => null }));
vi.mock("@/components/company-files/record-files", () => ({ RecordFiles: () => null }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("@/components/masterdata/archive-control", () => ({ ArchiveControl: () => null }));
vi.mock("@/components/equipment/equipment-section", () => ({ UnitDriverSections: () => <h3>Drivers</h3> }));
vi.mock("@/components/maintenance/unit-maintenance", () => ({ UnitMaintenance: () => null }));
vi.mock("@/components/safety/compliance-section", () => ({ SafetyPapers: () => null }));
vi.mock("@/lib/fleet/hooks", () => ({ openHookForTrailer: async () => null, listHooks: async () => [] }));
vi.mock("@/lib/fleet/hook-options", () => ({ listTruckOptions: async () => [], listDriverOptions: async () => [] }));
vi.mock("@/components/fleet/hook-section", () => ({ HookSection: () => <p>Not hooked to a truck</p> }));
vi.mock("@/components/fleet/hook-to-truck-dialog", () => ({ HookToTruckDialog: () => null }));
vi.mock("@/components/fleet/assign-driver-dialog", () => ({ AssignDriverDialog: () => null }));
vi.mock("./trailer-form", () => ({ TrailerForm: () => null }));
vi.mock("@/components/shell/detail-panel", () => ({ DetailPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
let row: Record<string, unknown> | null = null;
let reads = 0;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      reads++;
      return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) };
    },
  }),
}));

import { requireModule } from "@/lib/auth/guards";
import { renderTrailerDetail } from "./trailer-detail";

const c = { organizationId: "o", canEdit: false, today: "2026-11-16", tz: "America/Chicago", displayTz: "America/Chicago", closeHref: "/trailers", searchParams: {}, href: () => "/trailers" } as unknown as DetailCtx;
const trailer = (o: Record<string, unknown>) => ({
  id: "r1", unit_number: "53012", status: "active", equipment_type: "dry_van", equipment_type_option: null, length_ft: 53, archived_at: null, ownership: "owned", ownership_option: null, notes: null, home_place: null, ...o,
});
const valueOf = (label: string) => screen.getByText(label).nextElementSibling ?? screen.getByText(label).parentElement!;

describe("trailer card: Home yard", () => {
  it("names the yard", async () => {
    row = trailer({ home_place: { name: "Yard #1", zone_kind: "yard", archived_at: null } });
    render(<>{await renderTrailerDetail("r1", c)}</>);
    expect(valueOf("Home yard").textContent).toBe("Yard #1");
  });

  it("marks an archived yard", async () => {
    row = trailer({ home_place: { name: "Yard #1", zone_kind: "yard", archived_at: "2026-11-01T00:00:00Z" } });
    render(<>{await renderTrailerDetail("r1", c)}</>);
    expect(valueOf("Home yard")).toHaveTextContent("Yard #1 (archived)");
  });

  it("without Places view: no Home yard row", async () => {
    placesView = false;
    try {
      row = trailer({ home_place: { name: "Yard #1", zone_kind: "yard", archived_at: null } });
      render(<>{await renderTrailerDetail("r1", c)}</>);
      expect(screen.queryByText("Home yard")).toBeNull();
    } finally {
      placesView = true;
    }
  });

  it("shows a dash without one", async () => {
    row = trailer({});
    render(<>{await renderTrailerDetail("r1", c)}</>);
    expect(valueOf("Home yard")).toHaveTextContent("—");
  });
});

describe("trailer card: sections behind a right", () => {
  // Company files: any folder's view right (safety or accounting); without one the block has nothing to show.
  const gated = ["Maintenance", "Safety papers", "Company files"];

  it("leaves out Maintenance, Safety papers and Company files without their view rights", async () => {
    row = trailer({});
    render(<>{await renderTrailerDetail("r1", c)}</>);
    for (const title of gated) expect(screen.queryByRole("button", { name: `Collapse ${title}` })).toBeNull();
  });

  it("keeps them with the rights", async () => {
    accessMock.allow = new Set(["maintenance:view", "safety:view"]);
    try {
      row = trailer({});
      render(<>{await renderTrailerDetail("r1", c)}</>);
      for (const title of gated) expect(screen.getByRole("button", { name: `Collapse ${title}` })).toBeInTheDocument();
    } finally {
      accessMock.allow = new Set();
    }
  });
});

describe("trailer card: sections per person", () => {
  it("follows the saved order and leaves a hidden section out", async () => {
    prefsMock.prefs = { order: ["truck", "details"], hidden: ["notes"], widths: {} };
    try {
      row = trailer({ notes: "Some note" });
      const { container } = render(<>{await renderTrailerDetail("r1", c)}</>);
      const titles = within(container).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
      expect(titles.slice(0, 2)).toEqual(["Truck", "Details"]);
      expect(titles).not.toContain("Notes");
    } finally {
      prefsMock.prefs = null;
    }
  });
});

describe("the card's guard", () => {
  it("runs before any read: a person without trailers view reads nothing", async () => {
    reads = 0;
    vi.mocked(requireModule).mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(renderTrailerDetail("r1", c)).rejects.toThrow("NEXT_REDIRECT");
    expect(requireModule).toHaveBeenCalledWith("trailers", "view");
    expect(reads).toBe(0);
  });
});
