import { render, screen } from "@testing-library/react";
import type { DetailCtx } from "@/components/masterdata/master-list-page";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/actions/trailers", () => ({ setTrailerArchived: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({})) }));
let placesView = true;
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string) => (m === "places" ? placesView : false) }));
vi.mock("@/lib/fleet/queries", () => ({ roomFleetPickOptions: vi.fn() }));
vi.mock("@/components/files/files-section", () => ({ FilesSection: () => null }));
vi.mock("@/components/company-files/record-files", () => ({ RecordFiles: () => null }));
vi.mock("@/components/masterdata/audit-feed", () => ({ AuditFeed: () => null }));
vi.mock("@/components/masterdata/archive-control", () => ({ ArchiveControl: () => null }));
vi.mock("@/components/equipment/equipment-section", () => ({ UnitDriverSections: () => null }));
vi.mock("@/components/maintenance/unit-maintenance", () => ({ UnitMaintenance: () => null }));
vi.mock("@/components/safety/compliance-section", () => ({ SafetyPapers: () => null }));
vi.mock("./trailer-form", () => ({ TrailerForm: () => null }));
vi.mock("@/components/shell/detail-panel", () => ({ DetailPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
let row: Record<string, unknown> | null = null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) }) }),
}));

import { renderTrailerDetail } from "./trailer-detail";

const c = { organizationId: "o", canEdit: false, today: "2026-11-16", tz: "America/Chicago", displayTz: "America/Chicago", closeHref: "/trailers", href: () => "/trailers" } as unknown as DetailCtx;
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
