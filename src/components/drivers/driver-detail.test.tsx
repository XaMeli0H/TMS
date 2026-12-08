import { render, screen, within } from "@testing-library/react";
import type { DetailCtx } from "@/components/masterdata/master-list-page";

vi.mock("server-only", () => ({}));
const prefsMock = vi.hoisted(() => ({ prefs: null as null | { order: string[]; hidden: string[]; widths: Record<string, number> } }));
vi.mock("@/lib/grid/prefs", () => ({ loadTablePrefs: async () => prefsMock.prefs, loadTableSettings: async () => ({ pageSize: 50, collapsed: [] }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTablePrefs: vi.fn(), saveTableSettings: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/drivers", () => ({ setDriverArchived: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({})) }));
const accessMock = vi.hoisted(() => ({ allow: new Set<string>() }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string, l: string) => accessMock.allow.has(`${m}:${l}`) }));
vi.mock("@/lib/drivers/filters", () => ({ listTeamOptions: vi.fn() }));
vi.mock("@/lib/masterdata/member-options", () => ({ listMemberOptions: vi.fn() }));
vi.mock("@/lib/equipment/queries", () => ({ listAssignableAssets: vi.fn() }));
vi.mock("@/components/company-files/record-files", () => ({ RecordFiles: () => null }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => <h3>Changes</h3> }));
vi.mock("@/components/masterdata/archive-control", () => ({ ArchiveControl: () => null }));
vi.mock("@/components/equipment/assign-dialog", () => ({ AssignDialog: () => null }));
vi.mock("@/components/equipment/equipment-section", () => ({ DriverEquipmentSections: () => <h3>Equipment</h3> }));
vi.mock("@/components/safety/compliance-section", () => ({ SafetyPapers: () => null }));
vi.mock("@/components/payroll/driver-pay", () => ({ DriverPay: () => null }));
vi.mock("./driver-form", () => ({ DriverForm: () => null }));
vi.mock("@/components/shell/detail-panel", () => ({ DetailPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
let row: Record<string, unknown> | null = null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) }) }),
}));

import { renderDriverDetail } from "./driver-detail";

const c = { organizationId: "o", canEdit: false, today: "2026-11-16", tz: "America/Chicago", displayTz: "America/Chicago", closeHref: "/drivers", href: () => "/drivers", searchParams: {} } as unknown as DetailCtx;

describe("driver card: sections behind a right", () => {
  // Company files: any folder's view right (safety or accounting); without one the block has nothing to show.
  const gated = ["Safety papers", "Pay", "Company files"];
  const driver = { id: "d1", first_name: "Ann", last_name: "Lee", driver_number: "D-1", driver_type: "company", status: "active", archived_at: null, notes: null };

  it("leaves out Safety papers and Pay without their view rights", async () => {
    row = driver;
    render(<>{await renderDriverDetail("d1", c)}</>);
    for (const title of gated) expect(screen.queryByRole("button", { name: `Collapse ${title}` })).toBeNull();
  });

  it("keeps them with the rights", async () => {
    accessMock.allow = new Set(["safety:view", "payroll:view"]);
    try {
      row = driver;
      render(<>{await renderDriverDetail("d1", c)}</>);
      for (const title of gated) expect(screen.getByRole("button", { name: `Collapse ${title}` })).toBeInTheDocument();
    } finally {
      accessMock.allow = new Set();
    }
  });
});

describe("driver card: sections per person", () => {
  it("follows the saved order and leaves a hidden section out", async () => {
    prefsMock.prefs = { order: ["equipment", "contact"], hidden: ["notes", "employment"], widths: {} };
    try {
      row = { id: "d1", first_name: "Ann", last_name: "Lee", driver_number: "D-1", driver_type: "company", status: "active", archived_at: null, notes: "A note" };
      const { container } = render(<>{await renderDriverDetail("d1", c)}</>);
      const titles = within(container).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
      expect(titles.slice(0, 2)).toEqual(["Equipment", "Contact"]);
      expect(titles).not.toContain("Notes");
      expect(titles).not.toContain("Employment");
      expect(screen.getByRole("button", { name: "Customize" })).toBeInTheDocument();
    } finally {
      prefsMock.prefs = null;
    }
  });
});
