import { render } from "@testing-library/react";
import type { FleetBoardRow } from "@/types/database";
import { fleetColumns, historyColumns } from "./fleet-columns";

const row: FleetBoardRow = {
  id: "t1",
  organization_id: "o1",
  unit_number: "1041",
  plate_number: "P1041TM",
  plate_state: "IL",
  status: "active",
  ownership: "owner_operator",
  ownership_label: null,
  vendor: "Rivera Hauling LLC",
  notes: "Fleet note",
  safety_notes: "Brake check monthly",
  archived_at: null,
  has_driver: true,
  is_owner_operator: true,
  driver_id: "d1",
  driver_name: "Pat Rivera",
  driver_phone: "+13125550140",
  driver_type: "owner_operator",
  trailer_id: "tl1",
  trailer_unit: "T-88",
  trailer_plate: null,
  trailer_equipment_type: "dry_van",
  trailer_type_label: null,
  trailer_ownership: "owned",
  trailer_ownership_label: null,
  open_repairs: 1,
  papers_due: ["driver_cdl"],
  board_hidden: false,
  board_hidden_by_hand: false,
  board_position: null,
};

const keys = (r: { drivers: boolean; trailers: boolean }) => fleetColumns(r).map((c) => c.key);

describe("fleetColumns", () => {
  it("offers driver columns only with drivers view and trailer columns only with trailers view", () => {
    expect(keys({ drivers: true, trailers: true })).toEqual(["truck", "status", "ownership", "owner", "driver", "phone", "driver_type", "trailer", "trailer_ownership", "trailer_plate", "tasks", "notes", "safety_notes"]);
    expect(keys({ drivers: false, trailers: true })).toEqual(["truck", "status", "ownership", "owner", "trailer", "trailer_ownership", "trailer_plate", "tasks", "notes", "safety_notes"]);
    expect(keys({ drivers: true, trailers: false })).toEqual(["truck", "status", "ownership", "owner", "driver", "phone", "driver_type", "tasks", "notes", "safety_notes"]);
  });
  it("adds the board controls as the first column only in edit mode", () => {
    const r = { drivers: false, trailers: false };
    expect(fleetColumns(r)[0].key).toBe("truck");
    expect(fleetColumns(r, { edit: true, boardOrder: true })[0].key).toBe("board_edit");
    // A button inside the row link would follow the link and drop the save (e2e fleet.spec.ts:73).
    expect(fleetColumns(r, { edit: true, boardOrder: true })[0].link).toBe(false);
  });
  it("links the driver, the phone and the trailer", () => {
    const cols = fleetColumns({ drivers: true, trailers: true });
    const html = (key: string) => render(<>{cols.find((c) => c.key === key)!.cell(row)}</>).container;
    expect(html("driver").querySelector("a")?.getAttribute("href")).toBe("/drivers?id=d1");
    expect(html("phone").querySelector("a")?.getAttribute("href")).toBe("tel:+13125550140");
    expect(html("phone").textContent).toBe("(312) 555-0140");
    expect(html("trailer").querySelector("a")?.getAttribute("href")).toBe("/trailers?id=tl1");
  });
  it("leaves the driver and trailer cells empty on a truck without them, and exports the texts", () => {
    const cols = fleetColumns({ drivers: true, trailers: true });
    const bare = { ...row, driver_id: null, driver_name: null, driver_phone: null, driver_type: null, trailer_id: null, trailer_unit: null, trailer_equipment_type: null, has_driver: false };
    expect(render(<>{cols.find((c) => c.key === "driver")!.cell(bare)}</>).container.textContent).toBe("");
    expect(cols.find((c) => c.key === "tasks")!.csv!(row)).toBe("1 open repair; CDL");
    expect(cols.find((c) => c.key === "driver_type")!.csv!(row)).toBe("Owner-operator");
    expect(cols.find((c) => c.key === "trailer")!.csvColumns!.map((c) => c.csv(row))).toEqual(["T-88", "Dry van"]);
  });
});

describe("historyColumns", () => {
  it("shows an open period as Now", () => {
    const cols = historyColumns("America/Chicago", { drivers: true });
    const open = { id: "a", organization_id: "o", started_at: "2026-03-03T15:00:00Z", ended_at: null, asset_type: "truck", truck_id: "t", trailer_id: null, unit_number: "1041", driver_id: "d", driver_name: "Pat Rivera", assigned_by_name: null, note: null, archived_at: null } as const;
    expect(render(<>{cols.find((c) => c.key === "ended")!.cell(open)}</>).container.textContent).toBe("Now");
    expect(render(<>{cols.find((c) => c.key === "started")!.cell(open)}</>).container.textContent).toContain("9:00");
    expect(cols.find((c) => c.key === "started")!.csv!(open)).toBe("2026-03-03 09:00 -06:00");
    expect(cols.find((c) => c.key === "unit")!.pinned).toBe(true);
    expect(historyColumns("America/Chicago", { drivers: false }).map((c) => c.key)).not.toContain("driver");
  });
});
