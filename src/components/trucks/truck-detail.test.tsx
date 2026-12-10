import { render, screen, within } from "@testing-library/react";
import type { DetailCtx } from "@/components/masterdata/master-list-page";

vi.mock("server-only", () => ({}));
const prefsMock = vi.hoisted(() => ({ prefs: null as null | { order: string[]; hidden: string[]; widths: Record<string, number> } }));
vi.mock("@/lib/grid/prefs", () => ({ loadTablePrefs: async () => prefsMock.prefs, loadTableSettings: async () => ({ pageSize: 50, collapsed: [] }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTablePrefs: vi.fn(), saveTableSettings: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/trucks", () => ({ setTruckArchived: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({})) }));
const accessMock = vi.hoisted(() => ({ allow: new Set<string>() }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string, l: string) => accessMock.allow.has(`${m}:${l}`) }));
vi.mock("@/lib/fleet/queries", () => ({ fleetPickOptions: vi.fn(), listFleetLayout: vi.fn(async () => []) }));
vi.mock("@/components/files/files-section", () => ({ FilesSection: () => null }));
vi.mock("@/components/company-files/record-files", () => ({ RecordFiles: () => null }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("@/components/masterdata/archive-control", () => ({ ArchiveControl: () => null }));
const sectionsMock = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock("@/components/equipment/equipment-section", () => ({
  UnitDriverSections: (p: Record<string, unknown>) => {
    sectionsMock.props = p;
    return <h3>Drivers</h3>;
  },
}));
vi.mock("@/components/maintenance/unit-maintenance", () => ({ UnitMaintenance: () => null }));
vi.mock("@/components/accounting/truck-expenses", () => ({ TruckExpenses: () => null }));
vi.mock("@/components/safety/compliance-section", () => ({ SafetyPapers: () => null }));
vi.mock("@/lib/fleet/hooks", () => ({ openHookForTruck: async () => null, listHooks: async () => [] }));
vi.mock("@/lib/fleet/hook-options", () => ({ listTrailerOptions: async () => [], listDriverOptions: async () => [] }));
vi.mock("@/components/fleet/hook-section", () => ({ HookSection: () => <p>No trailer hooked</p> }));
vi.mock("@/components/fleet/hook-trailer-dialog", () => ({ HookTrailerDialog: () => null }));
vi.mock("@/components/fleet/assign-driver-dialog", () => ({ AssignDriverDialog: () => null }));
vi.mock("./truck-form", () => ({ TruckForm: () => null }));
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
import { renderTruckDetail } from "./truck-detail";

const c = { organizationId: "o", canEdit: false, today: "2026-11-16", tz: "America/Chicago", displayTz: "America/Chicago", closeHref: "/trucks", searchParams: {}, href: () => "/trucks" } as unknown as DetailCtx;
const truck = (o: Record<string, unknown>) => ({ id: "t1", unit_number: "1041", status: "active", archived_at: null, ownership: "owned", ownership_option: null, odometer_mi: null, notes: null, safety_notes: null, ...o });

describe("truck card: Safety notes", () => {
  it("shows the notes with their line breaks", async () => {
    row = truck({ safety_notes: "Low clearance\nCheck brakes" });
    const { container } = render(<>{await renderTruckDetail("t1", c)}</>);
    expect(screen.getByRole("heading", { name: "Safety notes" })).toBeInTheDocument();
    const p = container.querySelector("[data-truck-safety-notes]")!;
    expect(p.textContent).toBe("Low clearance\nCheck brakes");
    expect(p).toHaveClass("whitespace-pre-wrap");
  });

  it("is left out when there are none, like Notes", async () => {
    for (const safety_notes of [null, ""]) {
      row = truck({ safety_notes, notes: null });
      const { container, unmount } = render(<>{await renderTruckDetail("t1", c)}</>);
      expect(screen.queryByRole("heading", { name: "Safety notes" })).toBeNull();
      expect(container.querySelector("[data-truck-safety-notes]")).toBeNull();
      expect(screen.queryByRole("heading", { name: "Notes" })).toBeNull();
      unmount();
    }
  });
});

describe("truck card: Trailer block", () => {
  it("sits right after Drivers, with the same title as its heading", async () => {
    row = truck({});
    const { container } = render(<>{await renderTruckDetail("t1", c)}</>);
    const titles = within(container).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles.indexOf("Trailer")).toBe(titles.indexOf("Drivers") + 1);
    expect(screen.getByText("No trailer hooked")).toBeInTheDocument();
  });
});

describe("truck card: Assign links on empty seats", () => {
  const href = (p: Record<string, string | null>) =>
    `/trucks?${Object.entries(p).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join("&")}`;
  const cx = { ...c, href } as unknown as DetailCtx;

  it("hands both seats their Assign link with drivers:edit", async () => {
    accessMock.allow = new Set(["drivers:edit"]);
    try {
      row = truck({});
      render(<>{await renderTruckDetail("t1", cx)}</>);
      expect(sectionsMock.props?.assignHref).toEqual({ primary: "/trucks?assign=driver", co: "/trucks?assign=co" });
    } finally {
      accessMock.allow = new Set();
    }
  });

  it("gives no Assign link without drivers:edit, or on an archived truck", async () => {
    // Read the props of this render only: a function call is not narrowed by the reset above it.
    const seen = (): Record<string, unknown> | null => sectionsMock.props;
    row = truck({});
    sectionsMock.props = null;
    const first = render(<>{await renderTruckDetail("t1", cx)}</>);
    expect(seen()).not.toBeNull();
    expect(seen()?.assignHref).toBeUndefined();
    first.unmount();
    accessMock.allow = new Set(["drivers:edit"]);
    try {
      row = truck({ archived_at: "2026-11-01T00:00:00Z" });
      sectionsMock.props = null;
      render(<>{await renderTruckDetail("t1", cx)}</>);
      expect(seen()).not.toBeNull();
      expect(seen()?.assignHref).toBeUndefined();
    } finally {
      accessMock.allow = new Set();
    }
  });
});

describe("truck card: sections behind a right", () => {
  // Company files: any folder's view right (safety or accounting); without one the block has nothing to show.
  const gated = ["Maintenance", "Expenses", "Safety papers", "Company files"];

  it("leaves out Maintenance, Expenses, Safety papers and Company files without their view rights", async () => {
    row = truck({});
    render(<>{await renderTruckDetail("t1", c)}</>);
    for (const title of gated) expect(screen.queryByRole("button", { name: `Collapse ${title}` })).toBeNull();
  });

  it("keeps them with the rights", async () => {
    accessMock.allow = new Set(["maintenance:view", "accounting:view", "safety:view"]);
    try {
      row = truck({});
      render(<>{await renderTruckDetail("t1", c)}</>);
      for (const title of gated) expect(screen.getByRole("button", { name: `Collapse ${title}` })).toBeInTheDocument();
    } finally {
      accessMock.allow = new Set();
    }
  });
});

describe("truck card: sections per person", () => {
  it("follows the saved order and leaves a hidden section out", async () => {
    prefsMock.prefs = { order: ["drivers", "details"], hidden: ["notes"], widths: {} };
    try {
      row = truck({ notes: "Some note" });
      const { container } = render(<>{await renderTruckDetail("t1", c)}</>);
      const titles = within(container).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
      expect(titles.slice(0, 2)).toEqual(["Drivers", "Details"]);
      expect(titles).not.toContain("Notes");
    } finally {
      prefsMock.prefs = null;
    }
  });
});

describe("the card's guard", () => {
  it("runs before any read: a person without trucks view reads nothing", async () => {
    reads = 0;
    vi.mocked(requireModule).mockRejectedValueOnce(new Error("NEXT_REDIRECT"));
    await expect(renderTruckDetail("t1", c)).rejects.toThrow("NEXT_REDIRECT");
    expect(requireModule).toHaveBeenCalledWith("trucks", "view");
    expect(reads).toBe(0);
  });
});
