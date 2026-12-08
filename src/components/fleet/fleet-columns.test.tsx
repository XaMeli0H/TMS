import { render } from "@testing-library/react";
import type { FleetBoardRow } from "@/types/database";
import { fleetColumns, historyColumns, looseTrailerColumns } from "./fleet-columns";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));
vi.mock("@/lib/actions/fleet-tags", () => ({ setTruckTags: vi.fn(), createTruckTag: vi.fn() }));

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
  tag_ids: [],
  tags: [],
};

const keys = (r: { drivers: boolean; trailers: boolean }) => fleetColumns(r).map((c) => c.key);

describe("fleetColumns", () => {
  it("offers driver columns only with drivers view and trailer columns only with trailers view", () => {
    expect(keys({ drivers: true, trailers: true })).toEqual(["truck", "tags", "status", "ownership", "owner", "driver", "phone", "driver_type", "trailer", "trailer_ownership", "trailer_plate", "tasks", "notes", "safety_notes"]);
    expect(keys({ drivers: false, trailers: true })).toEqual(["truck", "tags", "status", "ownership", "owner", "trailer", "trailer_ownership", "trailer_plate", "tasks", "notes", "safety_notes"]);
    expect(keys({ drivers: true, trailers: false })).toEqual(["truck", "tags", "status", "ownership", "owner", "driver", "phone", "driver_type", "tasks", "notes", "safety_notes"]);
  });
  it("adds the board controls as the first column only in edit mode", () => {
    const r = { drivers: false, trailers: false };
    expect(fleetColumns(r)[0].key).toBe("truck");
    expect(fleetColumns(r, { edit: true, boardOrder: true })[0].key).toBe("board_edit");
    // A button inside the row link would follow the link and drop the save (e2e fleet.spec.ts:73).
    expect(fleetColumns(r, { edit: true, boardOrder: true })[0].link).toBe(false);
  });
  it("offers a hideable Tags column after Truck that shows the chips, and exports the names", () => {
    const cols = fleetColumns({ drivers: false, trailers: false });
    const tags = cols.find((c) => c.key === "tags")!;
    expect(cols.indexOf(tags)).toBe(1);
    expect(tags.hideable).not.toBe(false);
    const withTags = { ...row, tag_ids: ["g1", "g2"], tags: [{ id: "g1", name: "Reefer", color: "blue" as const }, { id: "g2", name: "Local", color: "red" as const }] };
    expect(render(<>{tags.cell(withTags)}</>).container.textContent).toBe("ReeferLocal");
    expect(tags.csv!(withTags)).toBe("Reefer, Local");
    expect(render(<>{tags.cell(row)}</>).container.textContent).toBe("");
  });
  it("adds a tag picker button to the Tags cell only in edit mode", () => {
    const all = [{ id: "g1", name: "Reefer", color: "blue" as const }];
    const r = { drivers: false, trailers: false };
    const plain = fleetColumns(r, { tags: all }).find((c) => c.key === "tags")!;
    expect(render(<>{plain.cell(row)}</>).container.querySelector("button")).toBeNull();
    const edit = fleetColumns(r, { edit: true, tags: all }).find((c) => c.key === "tags")!;
    expect(edit.link).toBe(false);
    expect(render(<>{edit.cell(row)}</>).container.querySelector("button")).not.toBeNull();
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
  it("adds a Change trailer or Hook trailer link to the Trailer cell only in edit mode with hookHref", () => {
    const r = { drivers: false, trailers: true };
    const hookHref = (id: string) => `/fleet?hook_truck=${id}`;
    const cell = (opts: Parameters<typeof fleetColumns>[1], data: FleetBoardRow) => render(<>{fleetColumns(r, opts).find((c) => c.key === "trailer")!.cell(data)}</>).container;
    const withTrailer = cell({ edit: true, hookHref }, row).querySelector('a[aria-label="Change trailer on truck 1041"]');
    expect(withTrailer?.textContent).toBe("Change trailer");
    expect(withTrailer?.getAttribute("href")).toBe("/fleet?hook_truck=t1");
    const bare = { ...row, trailer_id: null, trailer_unit: null, trailer_equipment_type: null };
    const without = cell({ edit: true, hookHref }, bare).querySelector('a[aria-label="Hook trailer on truck 1041"]');
    expect(without?.textContent).toBe("Hook trailer");
    expect(fleetColumns(r, { edit: true, hookHref }).find((c) => c.key === "trailer")!.link).toBe(false);
    expect(cell({ edit: true }, row).textContent).toBe("T-88Dry van");
    expect(cell({ hookHref }, row).textContent).toBe("T-88Dry van");
    expect(fleetColumns(r, { hookHref }).find((c) => c.key === "trailer")!.link).toBeUndefined();
    expect(fleetColumns(r, { edit: true, hookHref }).find((c) => c.key === "trailer")!.csvColumns!.map((c) => c.csv(row))).toEqual(["T-88", "Dry van"]);
  });
});

describe("looseTrailerColumns", () => {
  it("has no Driver column", () => {
    expect(looseTrailerColumns({ yards: true }).map((c) => c.key)).toEqual(["unit", "yard", "type", "status", "ownership", "plate"]);
  });
});

describe("historyColumns", () => {
  it("shows an open period as Now", () => {
    const cols = historyColumns("America/Chicago", { drivers: true, trailers: true });
    const open = { id: "a", organization_id: "o", started_at: "2026-03-03T15:00:00Z", ended_at: null, asset_type: "truck", truck_id: "t", trailer_id: null, unit_number: "1041", driver_id: "d", driver_name: "Pat Rivera", assigned_by_name: null, note: null, archived_at: null, hooked_truck_id: null, hooked_truck_unit: null } as const;
    expect(render(<>{cols.find((c) => c.key === "ended")!.cell(open)}</>).container.textContent).toBe("Now");
    expect(render(<>{cols.find((c) => c.key === "started")!.cell(open)}</>).container.textContent).toContain("9:00");
    expect(cols.find((c) => c.key === "started")!.csv!(open)).toBe("2026-03-03 09:00 -06:00");
    expect(cols.find((c) => c.key === "unit")!.pinned).toBe(true);
    expect(historyColumns("America/Chicago", { drivers: false, trailers: true }).map((c) => c.key)).not.toContain("driver");
  });

  it("names the truck a trailer was hooked to, only for a reader of trailers", () => {
    const hook = { id: "h", organization_id: "o", started_at: "2026-03-03T15:00:00Z", ended_at: null, asset_type: "trailer", truck_id: null, trailer_id: "r", unit_number: "53012", driver_id: null, driver_name: null, assigned_by_name: null, note: null, archived_at: null, hooked_truck_id: "t", hooked_truck_unit: "1041" } as const;
    const truck = historyColumns("America/Chicago", { drivers: true, trailers: true }).find((c) => c.key === "hooked_truck");
    expect(truck?.header).toBe("On truck");
    expect(render(<>{truck!.cell(hook)}</>).container.textContent).toBe("1041");
    expect(truck!.csv!(hook)).toBe("1041");
    expect(historyColumns("America/Chicago", { drivers: true, trailers: false }).map((c) => c.key)).not.toContain("hooked_truck");
  });
});
