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

  it("tabs in order; filters dispatcher, customer, status, pickup", () => {
    expect(Object.keys(LOAD_LIST.tabs)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
    expect(filters.map((f) => [f.key, f.type])).toEqual([
      ["dispatcher", "enum"],
      ["customer", "enum"],
      ["status", "enum"],
      ["pickup", "date"],
    ]);
    expect(filters.map((f) => f.label)).toEqual(["Dispatcher", "Customer", "Status", "Pickup"]);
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

  it("search looks in load number, customer reference, customer, driver and truck", () => {
    expect(planList(LOAD_LIST, parseGridState({ q: "1041" }, schema)).or).toBe(
      "load_number.ilike.%1041%,customer_ref.ilike.%1041%,customer_name.ilike.%1041%,driver_name.ilike.%1041%,truck_unit.ilike.%1041%",
    );
  });
});
