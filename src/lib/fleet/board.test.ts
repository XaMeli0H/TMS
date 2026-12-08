import { gridSchemaFor, planList } from "@/lib/masterdata/list";
import { parseGridState } from "@/lib/grid/url-state";
import { FLEET_BOARD_LIST, isBoardOrder, showsOrderControls, FLEET_HISTORY_FILTERS, FLEET_HISTORY_LIST, historyFiltersFor, historyListFor, tasksText } from "./board";

const boardPlan = (q: Record<string, string> = {}) => planList(FLEET_BOARD_LIST, parseGridState(q, gridSchemaFor(FLEET_BOARD_LIST, [])));

describe("tasksText", () => {
  it("is empty without repairs or papers", () => {
    expect(tasksText({ open_repairs: 0, papers_due: [] })).toBe("");
  });
  it("counts open repairs and names the papers", () => {
    expect(tasksText({ open_repairs: 1, papers_due: [] })).toBe("1 open repair");
    expect(tasksText({ open_repairs: 2, papers_due: ["truck_inspection", "driver_cdl"] })).toBe("2 open repairs; Truck inspection, CDL");
    expect(tasksText({ open_repairs: 0, papers_due: ["trailer_registration", "driver_medical"] })).toBe("Trailer registration, Medical card");
  });
});

describe("FLEET_BOARD_LIST tabs", () => {
  it("lists live trucks in the all tab", () => {
    const p = boardPlan();
    expect(p.source).toBe("fleet_board");
    expect(p.archived).toBe(false);
    expect(p.eq).toEqual([["board_hidden", false]]);
  });
  it("has the hidden and trailers tabs after the board tabs", () => {
    expect(Object.keys(FLEET_BOARD_LIST.tabs)).toEqual(["all", "with_driver", "no_driver", "owner_operators", "hidden", "trailers"]);
    expect(FLEET_BOARD_LIST.tabs.with_driver.eq).toEqual({ has_driver: true, board_hidden: false });
    expect(boardPlan({ tab: "hidden" }).eq).toEqual([["board_hidden", true]]);
  });
  it("orders by board position (nulls last), then unit, then id, unless a column sort is asked", () => {
    expect(boardPlan().order).toEqual([
      { column: "board_position", ascending: true, nullsLast: true },
      { column: "unit_number", ascending: true },
      { column: "id", ascending: true },
    ]);
  });
  it("knows the board order", () => {
    const state = (q: Record<string, string>) => parseGridState(q, gridSchemaFor(FLEET_BOARD_LIST, []));
    expect(isBoardOrder(state({}))).toBe(true);
    expect(isBoardOrder(state({ sort: "truck" }))).toBe(false);
    expect(isBoardOrder(state({ sort: "order" }))).toBe(true);
    expect(isBoardOrder(state({ sort: "-order" }))).toBe(false);
  });
  it("shows the drag handles only on the unfiltered All tab in board order", () => {
    const state = (q: Record<string, string>) => parseGridState(q, gridSchemaFor(FLEET_BOARD_LIST, []));
    expect(showsOrderControls(state({}))).toBe(true);
    expect(showsOrderControls(state({ tab: "all" }))).toBe(true);
    expect(showsOrderControls(state({ tab: "no_driver" }))).toBe(false);
    expect(showsOrderControls(state({ tab: "hidden" }))).toBe(false);
    expect(showsOrderControls(state({ q: "10" }))).toBe(false);
    expect(showsOrderControls(state({ sort: "truck" }))).toBe(false);
    expect(showsOrderControls({ ...state({}), filters: { enums: { status: ["active"] }, texts: {}, dates: {} } })).toBe(false);
  });
  it("selects the board columns of migration 0045", () => {
    for (const c of ["board_hidden", "board_hidden_by_hand", "board_position"]) expect(FLEET_BOARD_LIST.select).toContain(c);
  });
  it("narrows by the view's computed columns", () => {
    expect(boardPlan({ tab: "with_driver" }).eq).toEqual([["has_driver", true], ["board_hidden", false]]);
    expect(boardPlan({ tab: "no_driver" }).eq).toEqual([["has_driver", false], ["board_hidden", false]]);
    expect(boardPlan({ tab: "owner_operators" }).eq).toEqual([["is_owner_operator", true], ["board_hidden", false]]);
  });
  it("searches unit, plate, vendor, driver, phone and trailer", () => {
    const or = boardPlan({ q: "1041" }).or ?? "";
    for (const c of ["unit_number", "plate_number", "vendor", "driver_name", "driver_phone", "trailer_unit"]) expect(or).toContain(`${c}.ilike`);
  });
  it("sorts by unit with a stable tie-breaker, and by driver on request", () => {
    expect(boardPlan({ sort: "truck" }).order).toEqual([{ column: "unit_number", ascending: true }, { column: "id", ascending: true }]);
    expect(boardPlan({ sort: "-driver" }).order[0]).toEqual({ column: "driver_name", ascending: false });
  });
  it("selects named columns of the view, never *", () => {
    expect(FLEET_BOARD_LIST.select).not.toContain("*");
    expect(FLEET_BOARD_LIST.select).toContain("papers_due");
  });
});

describe("FLEET_HISTORY_LIST", () => {
  const plan = (q: Record<string, string>) => planList(FLEET_HISTORY_LIST, parseGridState(q, gridSchemaFor(FLEET_HISTORY_LIST, FLEET_HISTORY_FILTERS)));
  it("shows the newest period first", () => {
    expect(plan({}).order).toEqual([{ column: "started_at", ascending: false }, { column: "id", ascending: true }]);
  });
  it("filters by truck or trailer and searches unit and driver", () => {
    expect(plan({ "f.asset": "trailer" }).in).toEqual([["asset_type", ["trailer"]]]);
    const or = plan({ q: "Rivera" }).or ?? "";
    expect(or).toContain("unit_number.ilike");
    expect(or).toContain("driver_name.ilike");
  });
  it("reads the truck a trailer was hooked to (0056) and finds a hook period by that truck's unit", () => {
    expect(FLEET_HISTORY_LIST.select.split(", ")).toEqual(expect.arrayContaining(["hooked_truck_id", "hooked_truck_unit"]));
    expect(plan({ q: "1041" }).or ?? "").toContain("hooked_truck_unit.ilike");
  });
});

describe("history for a session without trailers view", () => {
  it("reads truck periods only and offers no Unit filter", () => {
    const rights = { drivers: true, trailers: false };
    const spec = historyListFor(rights);
    const plan = planList(spec, parseGridState({}, gridSchemaFor(spec, historyFiltersFor(rights))));
    expect(plan.eq).toEqual([["asset_type", "truck"]]);
    expect(historyFiltersFor(rights)).toEqual([]);
    expect(planList(FLEET_HISTORY_LIST, parseGridState({}, gridSchemaFor(FLEET_HISTORY_LIST, FLEET_HISTORY_FILTERS))).eq).toEqual([]);
    expect(historyListFor({ drivers: true, trailers: true })).toBe(FLEET_HISTORY_LIST);
  });
});
