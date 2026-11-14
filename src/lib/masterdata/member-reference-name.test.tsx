// Drivers and teams fix (from the Task 3 review): a manager reference whose
// name is not readable (deactivated member) reads "Inactive member" in the
// grids, the exports and the panels, as the edit forms already say.
import { driverColumns } from "@/components/drivers/driver-columns";
import { teamColumns } from "@/components/teams/team-columns";
import type { DriverListRow, TeamListRow } from "@/types/database";
import { memberReferenceName } from "./references";

describe("memberReferenceName", () => {
  it("the name; Inactive member for a set id without a readable name; null without a reference", () => {
    expect(memberReferenceName("m1", "Dana Whitfield")).toBe("Dana Whitfield");
    expect(memberReferenceName("m1", null)).toBe("Inactive member");
    expect(memberReferenceName("m1", "")).toBe("Unnamed member");
    expect(memberReferenceName(null, null)).toBeNull();
  });
});

describe("the grids and exports say Inactive member, not nothing", () => {
  it("driver grid: Fleet manager", () => {
    const col = driverColumns({ today: "2026-11-14", tz: "America/Chicago" }).find((c) => c.key === "fleet_manager")!;
    const row = { fleet_manager_member_id: "m1", fleet_manager_name: null } as DriverListRow;
    expect(col.csv!(row)).toBe("Inactive member");
    expect(col.cell(row)).toBe("Inactive member");
    expect(col.csv!({ fleet_manager_member_id: null, fleet_manager_name: null } as DriverListRow)).toBe("");
  });
  it("team grid: Manager", () => {
    const col = teamColumns.find((c) => c.key === "manager")!;
    expect(col.csv!({ manager_member_id: "m1", manager_name: null } as TeamListRow)).toBe("Inactive member");
    expect(col.csv!({ manager_member_id: null, manager_name: null } as TeamListRow)).toBe("");
  });
});
