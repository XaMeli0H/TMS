import { cleanup, render, screen } from "@testing-library/react";
import type { AccidentListRow } from "@/types/database";
import { accidentColumns } from "./accident-columns";

const row = (patch: Partial<AccidentListRow>): AccidentListRow =>
  ({
    id: "a",
    organization_id: "o",
    occurred_at: "2026-11-03T15:00:00Z",
    status: "waiting_insurance",
    status_changed_at: "2026-11-12T15:00:00Z",
    created_at: "2026-11-03T16:00:00Z",
    closed_at: null,
    city: null,
    state: null,
    severity: "minor",
    preventable: "undetermined",
    injuries: 0,
    fatalities: 0,
    damage_estimate_cents: null,
    ...patch,
  }) as AccidentListRow;

describe("accident columns", () => {
  const cols = accidentColumns({ today: "2026-11-15", tz: "America/Chicago" });

  it("put Days open and In status right after Status, not sortable", () => {
    const keys = cols.map((c) => c.key);
    expect(keys.slice(keys.indexOf("status"), keys.indexOf("status") + 3)).toEqual(["status", "days_open", "in_status"]);
    for (const k of ["days_open", "in_status"]) expect(cols.find((c) => c.key === k)!.sortable).toBeFalsy();
    expect(cols.find((c) => c.key === "days_open")!.header).toBe("Days open");
    expect(cols.find((c) => c.key === "in_status")!.header).toBe("In status");
  });

  it("give Status room for the longest status, and its full label as a title where the column is narrower", () => {
    const status = cols.find((c) => c.key === "status")!;
    expect(status.width).toBe(190);
    for (const [value, label] of [["waiting_police_report", "Waiting on police report"], ["waiting_insurance", "Waiting on insurance"], ["closed", "Closed"]] as const) {
      render(<>{status.cell(row({ status: value }))}</>);
      expect(screen.getByTitle(label).textContent).toBe(label);
      cleanup();
    }
  });

  it("export the days of an open case and a dash-free empty In status for a closed one", () => {
    const open = row({});
    const days = cols.find((c) => c.key === "days_open")!;
    const inStatus = cols.find((c) => c.key === "in_status")!;
    expect(days.csv!(open)).toBe("12");
    expect(inStatus.csv!(open)).toBe("3");
    const closed = row({ status: "closed", closed_at: "2026-11-08T15:00:00Z" });
    expect(days.csv!(closed)).toBe("5");
    expect(inStatus.csv!(closed)).toBe("");
  });
});
