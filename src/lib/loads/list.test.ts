import { parseGridState } from "@/lib/grid/url-state";
import { gridSchemaFor, planList } from "@/lib/masterdata/list";
import { LOAD_LIST, LOAD_LIST_COLUMNS, loadFilterDefs, MAX_URL_INACTIVE_DISPATCHERS, urlInactiveDispatcherIds } from "./list";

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

  it("tabs in order; filters dispatcher, customer, status, pickup, delivered, entered", () => {
    expect(Object.keys(LOAD_LIST.tabs)).toEqual(["active", "booked", "delivered", "needs_billing", "all", "cancelled"]);
    expect(filters.map((f) => [f.key, f.type])).toEqual([
      ["dispatcher", "enum"],
      ["customer", "enum"],
      ["status", "enum"],
      ["pickup", "date"],
      ["delivered", "date"],
      ["entered", "date"],
      ["pending", "enum"],
    ]);
    expect(filters.map((f) => f.label)).toEqual(["Dispatcher", "Customer", "Status", "Pickup", "Delivered", "Entered", "Pending charges"]);
  });

  it("the pending charges filter keeps loads with money still pending, without reading the column", () => {
    const plan = planList(LOAD_LIST, parseGridState({ tab: "all", "f.pending": "yes" }, schema), { tz: "America/Chicago" });
    expect(plan.range).toEqual([["pending_cents", { gte: "1" }]]);
    expect(plan.in).toEqual([]);
    expect(LOAD_LIST_COLUMNS).not.toContain("pending_cents");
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

  it("search looks in load number, customer reference, customer, driver, truck, trailer, every stop's place and city, dispatcher and trip", () => {
    expect(planList(LOAD_LIST, parseGridState({ q: "1041" }, schema)).or).toBe(
      'load_number.ilike."%1041%",customer_ref.ilike."%1041%",customer_name.ilike."%1041%",driver_name.ilike."%1041%",truck_unit.ilike."%1041%",trailer_unit.ilike."%1041%",stop_search.ilike."%1041%",legacy_load_number.ilike."%1041%",dispatcher_name.ilike."%1041%",trip_number.ilike."%1041%"',
    );
  });

  // Fix wave D, D-3: a city or a place name of any stop; still one filter on the one view, so one row per load and an exact count.
  it("a city or place name is one or() on load_list, with no join that could repeat a load", () => {
    const plan = planList(LOAD_LIST, parseGridState({ q: "Circle City", tab: "all" }, schema));
    expect(plan.source).toBe("load_list");
    expect(plan.or).toContain('stop_search.ilike."%Circle City%"');
    expect(plan.select).toBe(LOAD_LIST.select);
    expect(plan.select.split(",")).not.toContain("stop_search");
  });

  it("the search box: a short placeholder that never gets cut; what it searches and that Enter runs it in its name (fix wave 1115, item 9)", () => {
    expect(schema.searchPlaceholder).toBe("Search loads");
    expect(schema.searchPlaceholder!.length).toBeLessThanOrEqual(20);
    expect(schema.searchHint).toBe("Search by load, customer, city, driver, dispatcher or unit, then press Enter");
  });
});

describe("a former dispatcher from a link (a Reports row of a member deactivated since)", () => {
  const ACTIVE = "00000000-0000-4000-8000-0000000000a1";
  const FORMER = "00000000-0000-4000-8000-0000000000f1";
  const STRANGER = "00000000-0000-4000-8000-0000000000e1";
  const defs = loadFilterDefs({ members: [{ id: ACTIVE, name: "Sam Reed" }], customers: [], inactiveDispatchers: [{ id: FORMER, name: "Dana Fox" }] });
  const schema = gridSchemaFor(LOAD_LIST, defs);

  it("the URL's candidates: uuids that are not active members, each once, capped", () => {
    expect(urlInactiveDispatcherIds(`${ACTIVE},${FORMER}, ${FORMER.toUpperCase()},nope`, [ACTIVE])).toEqual([FORMER]);
    expect(urlInactiveDispatcherIds([FORMER, STRANGER], [])).toEqual([FORMER, STRANGER]);
    expect(urlInactiveDispatcherIds(undefined, [])).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(urlInactiveDispatcherIds(many.join(","), [])).toHaveLength(MAX_URL_INACTIVE_DISPATCHERS);
  });

  it("is accepted from the URL and filters the list by dispatcher_member_id, keeping the list's columns", () => {
    const st = parseGridState({ tab: "delivered", "f.dispatcher": FORMER, "f.delivered": "2026-11-01..2026-11-15" }, schema);
    expect(st.filters.enums.dispatcher).toEqual([FORMER]);
    const plan = planList(LOAD_LIST, st, { tz: "America/Chicago" });
    expect(plan.in).toContainEqual(["dispatcher_member_id", [FORMER]]);
    expect(plan.select).toBe(LOAD_LIST_COLUMNS.join(","));
  });

  it("is named \"<name> · inactive\" for the chip, but never offered in the menu", () => {
    const d = defs[0];
    if (d.type !== "enum") throw new Error("dispatcher is an enum filter");
    expect(d.options).toEqual([{ value: ACTIVE, label: "Sam Reed" }]);
    expect(d.hiddenOptions).toEqual([{ value: FORMER, label: "Dana Fox · inactive" }]);
    const unnamed = loadFilterDefs({ members: [], customers: [], inactiveDispatchers: [{ id: FORMER, name: null }] })[0];
    expect(unnamed.type === "enum" && unnamed.hiddenOptions).toEqual([{ value: FORMER, label: "Inactive member" }]);
  });

  it("an id that is no former dispatcher of the room is still dropped", () => {
    expect(parseGridState({ "f.dispatcher": STRANGER }, schema).filters.enums.dispatcher).toBeUndefined();
    const plain = gridSchemaFor(LOAD_LIST, loadFilterDefs({ members: [], customers: [] }));
    expect(parseGridState({ "f.dispatcher": FORMER }, plain).filters.enums.dispatcher).toBeUndefined();
  });
});

describe("search by dispatcher and trip (group 3)", () => {
  it("search includes dispatcher and trip", () => {
    expect(LOAD_LIST.search).toEqual(expect.arrayContaining(["dispatcher_name", "trip_number"]));
    expect(LOAD_LIST.searchHint).toBe("Search by load, customer, city, driver, dispatcher or unit, then press Enter");
    expect(LOAD_LIST_COLUMNS).toEqual(expect.arrayContaining(["trip_id", "trip_number"]));
  });
});
