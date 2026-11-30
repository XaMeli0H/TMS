import { render, screen } from "@testing-library/react";

const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("@/lib/equipment/queries", () => ({ listAssignments: vi.fn(async () => rows.value) }));
vi.mock("./release-button", () => ({ ReleaseButton: ({ label }: { label: string }) => <button type="button">{label}</button> }));

import { UnitDriverSections } from "./equipment-section";

const row = (id: string, driver: string, seat: "primary" | "co") => ({
  id,
  organization_id: "o1",
  driver_id: `d-${id}`,
  asset_type: "truck",
  truck_id: "t1",
  trailer_id: null,
  seat,
  started_at: "2026-11-02T15:00:00Z",
  ended_at: null,
  created_by: null,
  note: null,
  created_at: "2026-11-02T15:00:00Z",
  updated_at: "2026-11-02T15:00:00Z",
  driver_name: driver,
  unit_number: "1090",
});

describe("UnitDriverSections, truck seats (dispatchers Task 6)", () => {
  it("shows the truck's Driver and Co-driver rows by seat", async () => {
    rows.value = [row("a2", "Dana Ortiz", "co"), row("a1", "Lee Park", "primary")];
    render(await UnitDriverSections({ organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: true, canOpenDrivers: false }));
    expect(screen.getByText("Driver").closest("li")?.textContent).toContain("Lee Park");
    expect(screen.getByText("Co-driver").closest("li")?.textContent).toContain("Dana Ortiz");
    expect(screen.getByRole("button", { name: "Release truck from Dana Ortiz" })).toBeTruthy();
  });

  it("shows an open co-driver seat as a dash, and no co-driver row for a trailer", async () => {
    rows.value = [row("a1", "Lee Park", "primary")];
    const { unmount } = render(await UnitDriverSections({ organizationId: "o1", type: "truck", unitId: "t1", tz: "America/Chicago", canRelease: false, canOpenDrivers: false }));
    expect(screen.getByText("Co-driver").closest("li")?.textContent).toContain("—");
    unmount();
    rows.value = [{ ...row("a1", "Lee Park", "primary"), asset_type: "trailer", truck_id: null, trailer_id: "r1" }];
    render(await UnitDriverSections({ organizationId: "o1", type: "trailer", unitId: "r1", tz: "America/Chicago", canRelease: false, canOpenDrivers: false }));
    expect(screen.queryByText("Co-driver")).toBeNull();
  });
});
