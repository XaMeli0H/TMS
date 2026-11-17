import type { LoadListRow, LoadStopView } from "@/types/database";
import { GRV, loadRow, PDX, place, stopView } from "./form-model.fixtures";
import type { LoadDetail } from "./types";
import { lastDeliveryDay, loadWarnings } from "./warnings";

// Fix wave D (D-1, D-2): the card's warnings. "Today" is Nov 15, 2026 in the room's zone.
const TODAY = "2026-11-15";
const TZ = "America/Chicago";

/** An assigned load with Victor Okafor, truck 1034 and trailer 27724, delivering in Portland on Nov 16 (Pacific). */
function crewed(patch: Partial<LoadListRow> = {}, stops?: LoadStopView[]): LoadDetail {
  return {
    load: loadRow({
      status: "assigned",
      driver_id: "D-1",
      driver_name: "Victor Okafor",
      driver_status: "active",
      truck_id: "T-1",
      truck_unit: "1034",
      truck_status: "active",
      trailer_id: "R-1",
      trailer_unit: "27724",
      trailer_status: "active",
      ...patch,
    }),
    stops: stops ?? [
      stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-15T13:00:00Z" }),
      stopView(PDX, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-20T15:00:00Z", appointment_end: "2026-11-20T22:00:00Z" }),
    ],
    charges: [],
    events: [],
  };
}

const texts = (d: LoadDetail) => loadWarnings(d, TODAY, TZ).map((w) => w.text);

describe("loadWarnings", () => {
  it("nothing for a clean crew and route", () => {
    expect(loadWarnings(crewed(), TODAY, TZ)).toEqual([]);
  });

  it("D-1: the driver, truck and trailer on another load: one line each, the other load's number linked", () => {
    const on16 = { id: "L-16", load_number: "2611-00016", status: "loaded" as const };
    const w = loadWarnings(crewed({ driver_other_loads: [on16], truck_other_loads: [on16], trailer_other_loads: [on16, { id: "L-21", load_number: "2611-00021", status: "assigned" }] }), TODAY, TZ);
    expect(w).toEqual([
      { tone: "warn", text: "Victor Okafor is also on 2611-00016 (loaded)", links: [{ id: "L-16", number: "2611-00016" }] },
      { tone: "warn", text: "Truck 1034 is also on 2611-00016 (loaded)", links: [{ id: "L-16", number: "2611-00016" }] },
      // Fix wave 1115, item 2: the other loads by number, not "+1 more".
      {
        tone: "warn",
        text: "Trailer 27724 is also on 2611-00016 (loaded) and 2611-00021 (assigned)",
        links: [
          { id: "L-16", number: "2611-00016" },
          { id: "L-21", number: "2611-00021" },
        ],
      },
    ]);
  });

  it("fix wave 1115, item 2: up to three loads by number, then 'and N more'", () => {
    const ref = (n: number) => ({ id: `L-${n}`, load_number: `2611-000${n}`, status: "assigned" as const });
    expect(texts(crewed({ driver_other_loads: [ref(31), ref(32), ref(33)] }))).toEqual(["Victor Okafor is also on 2611-00031 (assigned), 2611-00032 (assigned) and 2611-00033 (assigned)"]);
    const w = loadWarnings(crewed({ driver_other_loads: [ref(31), ref(32), ref(33), ref(34), ref(35)] }), TODAY, TZ);
    expect(w.map((x) => x.text)).toEqual(["Victor Okafor is also on 2611-00031 (assigned), 2611-00032 (assigned), 2611-00033 (assigned) and 2 more"]);
    expect(w[0].links?.map((l) => l.number)).toEqual(["2611-00031", "2611-00032", "2611-00033"]);
  });

  it("fix wave 1115, item 2: no line for a load chained with this one on its truck; genuine overlaps stay", () => {
    const on15 = { id: "L-15", load_number: "2611-00015", status: "at_shipper" as const };
    const on40 = { id: "L-40", load_number: "2611-00040", status: "assigned" as const };
    const d = crewed({ driver_other_loads: [on15], truck_other_loads: [on15], trailer_other_loads: [on15, on40] });
    expect(loadWarnings(d, TODAY, TZ, ["L-15"]).map((x) => x.text)).toEqual(["Trailer 27724 is also on 2611-00040 (assigned)"]);
    expect(loadWarnings(d, TODAY, TZ).map((x) => x.text)).toHaveLength(3);
  });

  it("D-2: a driver who is not active; an expired CDL and medical card in the danger tone", () => {
    const w = loadWarnings(
      crewed({ driver_name: "XD Tester", driver_status: "pre_hire", driver_cdl_expires_on: "2025-10-01", driver_medical_card_expires_on: "2025-10-01" }),
      TODAY,
      TZ,
    );
    expect(w).toEqual([
      { tone: "bad", text: "XD Tester: CDL expired Oct 1, 2025" },
      { tone: "bad", text: "XD Tester: medical card expired Oct 1, 2025" },
      { tone: "warn", text: "XD Tester: status pre-hire" },
    ]);
  });

  it("D-2: a unit that is not in service and its expired inspection and registration, in the warn tone", () => {
    const w = loadWarnings(
      crewed({ truck_unit: "1031", truck_status: "out_of_service", truck_inspection_expires_on: "2026-11-02", truck_registration_expires_on: "2025-06-01", trailer_status: "needs_repair", trailer_registration_expires_on: "2026-01-31" }),
      TODAY,
      TZ,
    );
    expect(w.map((x) => [x.tone, x.text])).toEqual([
      ["warn", "Truck 1031: status out of service"],
      ["warn", "Truck 1031: annual inspection expired Nov 2, 2026"],
      ["warn", "Truck 1031: registration expired Jun 1, 2025"],
      ["warn", "Trailer 27724: status needs repair"],
      ["warn", "Trailer 27724: registration expired Jan 31, 2026"],
    ]);
  });

  it("a paper is good through its date; one that ends before the last delivery day is a softer line", () => {
    expect(texts(crewed({ driver_cdl_expires_on: TODAY }))).toEqual(["Victor Okafor: CDL expires Nov 15, 2026, before delivery"]);
    expect(loadWarnings(crewed({ truck_inspection_expires_on: "2026-11-19" }), TODAY, TZ)).toEqual([{ tone: "warn", text: "Truck 1034: annual inspection expires Nov 19, 2026, before delivery" }]);
    // The delivery window ends Nov 20 in Portland: a paper good through Nov 20 is not "before delivery" (and one far ahead says nothing).
    expect(texts(crewed({ driver_medical_card_expires_on: "2027-01-20", trailer_inspection_expires_on: "2027-03-01" }))).toEqual([]);
  });

  it("company rules: a CDL, medical card, inspection or registration ending within 30 days warns, once per paper", () => {
    // Good through the last delivery day (Nov 20), but within 30 days of today.
    expect(loadWarnings(crewed({ driver_medical_card_expires_on: "2026-11-20" }), TODAY, TZ)).toEqual([{ tone: "warn", text: "Victor Okafor: medical card expires Nov 20, 2026" }]);
    expect(texts(crewed({ driver_cdl_expires_on: "2026-12-15", truck_registration_expires_on: "2026-12-01", trailer_inspection_expires_on: "2026-11-30" }))).toEqual([
      "Victor Okafor: CDL expires Dec 15, 2026",
      "Truck 1034: registration expires Dec 1, 2026",
      "Trailer 27724: annual inspection expires Nov 30, 2026",
    ]);
    // Day 31 says nothing.
    expect(texts(crewed({ driver_cdl_expires_on: "2026-12-16" }))).toEqual([]);
    // Ending before delivery and within 30 days: only the "before delivery" line.
    expect(texts(crewed({ driver_cdl_expires_on: "2026-11-18" }))).toEqual(["Victor Okafor: CDL expires Nov 18, 2026, before delivery"]);
    // A Safety paper keeps its own rule: no line until it ends before delivery.
    expect(texts(crewed({ driver_compliance: [{ kind: "mvr", title: null, expires_on: "2026-11-25" }] }))).toEqual([]);
  });

  it("the last delivery day is the window's end in the delivery place's zone", () => {
    // 05:30Z on Nov 21 is still Nov 20 in Portland.
    const d = crewed({}, [
      stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-15T13:00:00Z" }),
      stopView(PDX, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-20T15:00:00Z", appointment_end: "2026-11-21T05:30:00Z" }),
    ]);
    expect(lastDeliveryDay(d, TZ)).toBe("2026-11-20");
    expect(lastDeliveryDay({ ...d, stops: [] }, TZ)).toBeNull();
    expect(lastDeliveryDay({ ...d, stops: [], load: { ...d.load, last_delivery_at: "2026-11-21T05:30:00Z", last_delivery_tz: "America/New_York" } }, TZ)).toBe("2026-11-21");
  });

  it("D-2: a banned place on the route, numbered among the stops of its kind, in the danger tone", () => {
    const banned = { ...place, id: "BG", name: "Border Gateway Warehouse", is_banned: true };
    const w = loadWarnings(
      crewed({}, [
        stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-15T13:00:00Z" }),
        stopView(banned, { id: "S-2", sequence: 2, stop_type: "pickup", appointment_start: "2026-11-16T13:00:00Z" }),
        stopView(banned, { id: "S-3", sequence: 3, stop_type: "delivery", appointment_start: "2026-11-18T13:00:00Z" }),
      ]),
      TODAY,
      TZ,
    );
    expect(w).toEqual([
      { tone: "bad", text: "Pickup 2, Border Gateway Warehouse, is banned" },
      { tone: "bad", text: "Delivery 1, Border Gateway Warehouse, is banned" },
    ]);
  });

  it("the danger lines come first", () => {
    expect(texts(crewed({ driver_status: "suspended", driver_name: "Hector Salinas", truck_inspection_expires_on: "2026-01-01", driver_cdl_expires_on: "2026-01-01" }))).toEqual([
      "Hector Salinas: CDL expired Jan 1, 2026",
      "Hector Salinas: status suspended",
      "Truck 1034: annual inspection expired Jan 1, 2026",
    ]);
  });

  it("a fixed order (R-6): danger lines (banned place, expired CDL, medical card), the driver's status, the truck's and trailer's lines, then the 'is also on' lines", () => {
    const banned = { ...place, id: "BG", name: "Border Gateway Warehouse", is_banned: true };
    const on16 = { id: "L-16", load_number: "2611-00016", status: "loaded" as const };
    const d = crewed(
      {
        driver_status: "suspended",
        driver_cdl_expires_on: "2026-01-01",
        driver_medical_card_expires_on: "2026-01-01",
        driver_other_loads: [on16],
        truck_status: "out_of_service",
        truck_registration_expires_on: "2026-01-01",
        truck_other_loads: [on16],
        trailer_status: "needs_repair",
        trailer_other_loads: [on16],
      },
      [
        stopView(banned, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-15T13:00:00Z" }),
        stopView(PDX, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-20T15:00:00Z", appointment_end: "2026-11-20T22:00:00Z" }),
      ],
    );
    expect(texts(d)).toEqual([
      "Pickup 1, Border Gateway Warehouse, is banned",
      "Victor Okafor: CDL expired Jan 1, 2026",
      "Victor Okafor: medical card expired Jan 1, 2026",
      "Victor Okafor: status suspended",
      "Truck 1034: status out of service",
      "Truck 1034: registration expired Jan 1, 2026",
      "Trailer 27724: status needs repair",
      "Victor Okafor is also on 2611-00016 (loaded)",
      "Truck 1034 is also on 2611-00016 (loaded)",
      "Trailer 27724 is also on 2611-00016 (loaded)",
    ]);
  });

  it("shown while booked, assigned or under way; nothing on a delivered or cancelled load", () => {
    const facts = { driver_status: "suspended" as const };
    for (const status of ["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"] as const) {
      expect(texts(crewed({ ...facts, status }))).toEqual(["Victor Okafor: status suspended"]);
    }
    expect(loadWarnings(crewed({ ...facts, status: "delivered" }), TODAY, TZ)).toEqual([]);
    expect(loadWarnings(crewed({ ...facts, status: "cancelled" }), TODAY, TZ)).toEqual([]);
  });

  it("no crew member, no crew lines; fields the row lacks read as nothing", () => {
    expect(loadWarnings(crewed({ driver_id: null, truck_id: null, trailer_id: null, driver_status: "suspended", truck_status: "out_of_service", driver_other_loads: [{ id: "x", load_number: "1", status: "loaded" }] }), TODAY, TZ)).toEqual([]);
    expect(loadWarnings(crewed({ driver_cdl_expires_on: undefined, driver_other_loads: undefined }), TODAY, TZ)).toEqual([]);
  });
});

// ── Safety (Phase 7): the crew's Safety papers, by the rule and words of CDL and inspection ──
describe("loadWarnings: Safety papers", () => {
  it("an expired driver paper is a danger line; a unit's is a warning; one ending before delivery warns", () => {
    const w = loadWarnings(
      crewed({
        driver_compliance: [
          { kind: "mvr", title: null, expires_on: "2026-10-01" },
          { kind: "drug_test", title: null, expires_on: "2026-11-18" },
          { kind: "annual_review", title: null, expires_on: "2027-06-01" },
        ],
        truck_compliance: [{ kind: "ifta_decal", title: null, expires_on: "2026-11-01" }],
        trailer_compliance: [{ kind: "other", title: "Port access permit", expires_on: "2026-11-14" }],
      }),
      TODAY,
      TZ,
    );
    expect(w).toEqual([
      { tone: "bad", text: "Victor Okafor: MVR expired Oct 1, 2026" },
      { tone: "warn", text: "Victor Okafor: drug test expires Nov 18, 2026, before delivery" },
      { tone: "warn", text: "Truck 1034: IFTA decal expired Nov 1, 2026" },
      { tone: "warn", text: "Trailer 27724: Port access permit expired Nov 14, 2026" },
    ]);
  });

  it("nothing for papers good through delivery, or without the column", () => {
    expect(texts(crewed({ driver_compliance: [{ kind: "mvr", title: null, expires_on: "2026-11-20" }] }))).toEqual([]);
    expect(texts(crewed({ driver_compliance: undefined, truck_compliance: undefined }))).toEqual([]);
  });
});
// ── end Safety ──
// ── Maintenance (Phase 8): a unit with an open repair (load_list's truck_open_repair / trailer_open_repair) ──
describe("loadWarnings: open repairs", () => {
  const repair = (problem: string, status: "in_service" | "reported" = "in_service") => ({ id: "RO", ro_number: "RO-2611-0001", problem, status, urgency: "urgent" as const });

  it("one line per unit with an open repair, after the units' own lines and before the busy lines", () => {
    const on16 = { id: "L-16", load_number: "2611-00016", status: "loaded" as const };
    const w = loadWarnings(crewed({ truck_status: "needs_repair", truck_open_repair: repair("Air leak at the left brake chamber"), trailer_open_repair: repair("Door seal torn", "reported"), truck_other_loads: [on16] }), TODAY, TZ);
    // Decision 11: "needs repair" beside the open repair is one fact: the repair's line alone.
    expect(w.map((x) => x.text)).toEqual([
      "Truck 1034 has an open repair: Air leak at the left brake chamber",
      "Trailer 27724 has an open repair: Door seal torn",
      "Truck 1034 is also on 2611-00016 (loaded)",
    ]);
    expect(w[0].tone).toBe("warn");
    // Without an open repair the status still says it; a truck on hold too.
    expect(texts(crewed({ truck_status: "needs_repair" }))).toEqual(["Truck 1034: status needs repair"]);
    expect(texts(crewed({ truck_status: "on_hold" }))).toEqual(["Truck 1034: status on hold"]);
  });

  it("quotes a long problem up to 80 characters; nothing without the unit or the repair", () => {
    const [line] = texts(crewed({ truck_open_repair: repair("x".repeat(120)) }));
    expect(line).toBe(`Truck 1034 has an open repair: ${"x".repeat(79)}…`);
    expect(texts(crewed({ truck_id: null, truck_open_repair: repair("Gone") }))).toEqual([]);
    expect(texts(crewed({ truck_open_repair: null, trailer_open_repair: undefined }))).toEqual([]);
  });

  it("none on a delivered load", () => {
    expect(texts(crewed({ status: "delivered", truck_open_repair: repair("Air leak") }))).toEqual([]);
  });
});
