import { parseGridState } from "@/lib/grid/url-state";
import { gridSchemaFor, planList } from "@/lib/masterdata/list";
import { LOAD_LIST, loadFilterDefs } from "./list";

const UUID = "00000000-0000-4000-8000-000000000001";

describe("LOAD_LIST: the plan of the loads screen and its export", () => {
  const filters = loadFilterDefs({ members: [], customers: [{ id: UUID, name: "TQL" }] });
  const schema = gridSchemaFor(LOAD_LIST, filters);

  it("plans tab, filters, search and the default sort", () => {
    const st = parseGridState({ tab: "needs_billing", "f.customer": UUID, "f.status": "delivered,lost", q: "26" }, schema); // the parser drops "lost"
    expect(planList(LOAD_LIST, st, { tz: "America/Chicago" })).toMatchObject({
      source: "load_list",
      eq: [["status", "delivered"]],
      in: [
        ["billing_status", ["not_ready", "missing_paperwork", "ready_to_bill"]],
        ["customer_id", [UUID]],
        ["status", ["delivered"]],
      ],
      range: [],
      order: [
        { column: "first_pickup_at", ascending: false },
        { column: "id", ascending: true },
      ],
    });
  });

  it("tabs in order; filters dispatcher, customer, status, pickup, delivered", () => {
    expect(Object.keys(LOAD_LIST.tabs)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
    expect(filters.map((f) => [f.key, f.type])).toEqual([
      ["dispatcher", "enum"],
      ["customer", "enum"],
      ["status", "enum"],
      ["pickup", "date"],
      ["delivered", "date"],
    ]);
    expect(filters.map((f) => f.label)).toEqual(["Dispatcher", "Customer", "Status", "Pickup", "Delivered"]);
  });

  it("a delivered range (Phase 6: the Reports screen's links) is whole days of delivered_at in the room's zone", () => {
    const st = parseGridState({ tab: "delivered", "f.customer": UUID, "f.delivered": "2026-11-01..2026-11-15" }, schema);
    expect(planList(LOAD_LIST, st, { tz: "America/Chicago" })).toMatchObject({
      eq: [["status", "delivered"]],
      in: [["customer_id", [UUID]]],
      range: [["delivered_at", { gte: "2026-11-01T05:00:00.000Z", lt: "2026-11-16T06:00:00.000Z" }]],
    });
  });

  it("a pickup range is whole days in the room's zone; a descending sort by a leading minus", () => {
    const st = parseGridState({ "f.pickup": "2026-11-16..2026-11-20", sort: "-rate" }, schema);
    expect(planList(LOAD_LIST, st, { tz: "America/Chicago" })).toMatchObject({
      range: [["first_pickup_at", { gte: "2026-11-16T06:00:00.000Z", lt: "2026-11-21T06:00:00.000Z" }]],
      order: [
        { column: "total_cents", ascending: false },
        { column: "id", ascending: true },
      ],
    });
  });

  it("unknown tab, sort and filter values degrade to the defaults", () => {
    const st = parseGridState({ tab: "nope", sort: "eta", "f.dispatcher": UUID, "f.pickup": "yesterday" }, schema);
    expect(planList(LOAD_LIST, st, { tz: "America/Chicago" })).toMatchObject({
      in: [["status", ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"]]],
      range: [],
      order: [
        { column: "first_pickup_at", ascending: false },
        { column: "id", ascending: true },
      ],
    });
  });

  it("search looks in load number, customer reference, customer, driver, truck, trailer and every stop's place and city", () => {
    expect(planList(LOAD_LIST, parseGridState({ q: "1041" }, schema)).or).toBe(
      "load_number.ilike.%1041%,customer_ref.ilike.%1041%,customer_name.ilike.%1041%,driver_name.ilike.%1041%,truck_unit.ilike.%1041%,trailer_unit.ilike.%1041%,stop_search.ilike.%1041%",
    );
  });

  // Fix wave D, D-3: a city or a place name of any stop; still one filter on the one view, so one row per load and an exact count.
  it("a city or place name is one or() on load_list, with no join that could repeat a load", () => {
    const plan = planList(LOAD_LIST, parseGridState({ q: "Circle City", tab: "all" }, schema));
    expect(plan.source).toBe("load_list");
    expect(plan.or).toContain("stop_search.ilike.%Circle City%");
    expect(plan.select).toBe(LOAD_LIST.select);
    expect(plan.select.split(",")).not.toContain("stop_search");
  });

  it("the search box says what it searches and that Enter runs it", () => {
    expect(schema.searchPlaceholder).toBe("Load, city, driver — press Enter");
    expect(schema.searchPlaceholder!.length).toBeLessThanOrEqual(34);
  });
});
