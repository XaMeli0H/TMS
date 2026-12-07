import { activeFirst, busyNote, complianceExpiredNote, customerOption, driverOption, expiredNote, filterOptions, loadStatusWords, normalizePickerQuery, PICKER_LIMIT, pickerEmpties, placeOption, statusNote, unitOption } from "./pickers";
import type { LoadFormOptions, PlaceOption } from "./types";

const dock: PlaceOption = {
  id: "p1",
  name: "Midwest Cold Storage",
  city: "Joliet",
  state: "IL",
  zip: "60431",
  timezone: "America/Chicago",
  lat: 41.52,
  lng: -88.08,
  is_banned: false,
};
const units = [
  unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" }),
  unitOption({ id: "2", unit_number: "1042", holder_name: null }),
  unitOption({ id: "3", unit_number: "1033", holder_name: null }),
];

describe("normalizePickerQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizePickerQuery("  tql   logistics ")).toBe("tql logistics");
    expect(normalizePickerQuery("a\t\n b")).toBe("a b");
    expect(normalizePickerQuery("   ")).toBe("");
  });

  it("caps the length at 60 characters, without a trailing space", () => {
    expect(normalizePickerQuery("x".repeat(100))).toHaveLength(60);
    expect(normalizePickerQuery(`${"a".repeat(59)} b`)).toBe("a".repeat(59));
  });

  it("keeps LIKE wildcards literally: the database escapes them", () => {
    expect(normalizePickerQuery(" 100%  fr_t \\ ")).toBe("100% fr_t \\");
  });
});

describe("filterOptions", () => {
  it("matches the label by substring, case-insensitive", () => {
    expect(filterOptions(units, "104").map((o) => o.label)).toEqual(["1041", "1042"]);
  });

  it("searches the detail too", () => {
    expect(filterOptions(units, "marcus").map((o) => o.label)).toEqual(["1041"]);
  });

  it("an empty or blank query keeps every option, up to the limit", () => {
    expect(filterOptions(units, "  ").map((o) => o.label)).toEqual(["1041", "1042", "1033"]);
    const many = Array.from({ length: 50 }, (_, i) => ({ value: String(i), label: `Unit ${i}` }));
    expect(filterOptions(many, "")).toHaveLength(PICKER_LIMIT);
    expect(filterOptions(many, "unit")).toHaveLength(PICKER_LIMIT);
  });

  it("normalizes the query first and treats wildcards literally", () => {
    const opts = [
      { value: "a", label: "100% Freight" },
      { value: "b", label: "1000 Freight" },
    ];
    expect(filterOptions(opts, "  100%   fr ").map((o) => o.value)).toEqual(["a"]);
    expect(filterOptions(opts, "1_0").map((o) => o.value)).toEqual([]);
  });
});

describe("option helpers", () => {
  it("customerOption: name, MC number as detail", () => {
    expect(customerOption({ id: "c", name: "TQL", mc_number: "411122" })).toMatchObject({ value: "c", label: "TQL", detail: "MC 411122" });
    expect(customerOption({ id: "c", name: "TQL", mc_number: null })).toEqual({ value: "c", label: "TQL" });
  });

  it("placeOption: city line as detail, banned flagged in the bad tone, the whole place as data", () => {
    // The reason is said once: under the place, not in its city line too.
    expect(placeOption({ ...dock, city: "Chicago", state: "IL", zip: "60607", is_banned: true })).toMatchObject({ detail: "Chicago, IL 60607", tone: "bad", blocked: "Can't use: banned" });
    expect(placeOption(dock).blocked).toBeUndefined();
    const ok = placeOption(dock);
    expect(ok).toMatchObject({ value: "p1", label: "Midwest Cold Storage", detail: "Joliet, IL 60431", data: dock });
    expect(ok.tone).toBeUndefined();
    expect(placeOption({ ...dock, zip: null }).detail).toBe("Joliet, IL");
    // Serialisable: it crosses the server→client boundary.
    expect(JSON.parse(JSON.stringify(ok))).toEqual(ok);
  });

  it("driverOption: name, driver number as detail", () => {
    expect(driverOption({ id: "d", name: "Marcus Hill", driver_number: "D-101", truck_id: null, trailer_id: null })).toEqual({ value: "d", label: "Marcus Hill", detail: "D-101" });
  });

  it("unitOption: unit number, holder as detail", () => {
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" })).toEqual({ value: "1", label: "1041", detail: "Marcus Hill" });
    expect(unitOption({ id: "2", unit_number: "1042", holder_name: null })).toEqual({ value: "2", label: "1042" });
  });
});

// ── Fix wave W2, item 2: what a dispatcher should know ──
describe("statuses in the pickers", () => {
  const d = (status?: string) => ({ id: "d", name: "Marcus Hill", driver_number: "D-101", truck_id: null, trailer_id: null, ...(status === undefined ? {} : { status }) });

  it("statusNote: the model's own label in lower case, nothing for active or absent", () => {
    expect(statusNote("driver", "suspended")).toBe("suspended");
    expect(statusNote("driver", "pre_hire")).toBe("pre-hire");
    expect(statusNote("driver", "lead")).toBe("lead");
    expect(statusNote("truck", "out_of_service")).toBe("out of service");
    expect(statusNote("truck", "needs_repair")).toBe("needs repair");
    expect(statusNote("truck", "on_hold")).toBe("on hold");
    expect(statusNote("trailer", "for_sale")).toBe("for sale");
    expect(statusNote("trailer", "inactive")).toBe("inactive");
    expect(statusNote("customer", "prospect")).toBe("potential");
    expect(statusNote("customer", "inactive")).toBe("inactive");
    expect(statusNote("truck", "active")).toBeNull();
    expect(statusNote("truck", undefined)).toBeNull();
    expect(statusNote("truck", null)).toBeNull();
    expect(statusNote("truck", 7)).toBeNull();
    // A value the model does not know yet is still shown, in plain words.
    expect(statusNote("truck", "in_the_shop")).toBe("in the shop");
  });

  it("a driver who is not active carries the status after the name, in the label the field keeps", () => {
    // Company rules: a driver who is not active is listed but not choosable, with the reason.
    expect(driverOption(d("suspended"))).toEqual({ value: "d", label: "Marcus Hill · suspended", detail: "D-101", blocked: "Can't assign: not active" });
    expect(driverOption(d("active"))).toEqual({ value: "d", label: "Marcus Hill", detail: "D-101" });
    // Absent (the options function before stream W1a's change) means active.
    expect(driverOption(d())).toEqual({ value: "d", label: "Marcus Hill", detail: "D-101" });
  });

  it("a unit that is not active carries its status; the holder stays the detail", () => {
    // Decision 11: a blocking status is the reason (said once); needs repair and on hold warn; an inactive truck is refused too (0029).
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill", status: "out_of_service" })).toEqual({ value: "1", label: "1041", detail: "Marcus Hill", blocked: "Can't assign: out of service" });
    expect(unitOption({ id: "2", unit_number: "27734", holder_name: null, status: "needs_repair" }, null, "trailer")).toEqual({ value: "2", label: "27734", tone: "warn", warning: "Needs repair" });
    expect(unitOption({ id: "3", unit_number: "1043", holder_name: null, status: "on_hold" }, null, "truck")).toEqual({ value: "3", label: "1043", tone: "warn", warning: "On hold" });
    expect(unitOption({ id: "4", unit_number: "1045", holder_name: null, status: "inactive" }, null, "truck")).toEqual({ value: "4", label: "1045", blocked: "Can't assign: inactive" });
    expect(unitOption({ id: "5", unit_number: "27735", holder_name: null, status: "out_of_service" }, null, "trailer")).toEqual({ value: "5", label: "27735", blocked: "Can't assign: out of service" });
  });

  it("a potential or inactive customer is marked the same way", () => {
    expect(customerOption({ id: "c", name: "TQL", mc_number: null, status: "prospect" })).toEqual({ value: "c", label: "TQL · potential" });
    expect(customerOption({ id: "c", name: "TQL", mc_number: "411122", status: "inactive" })).toMatchObject({ label: "TQL · inactive", detail: "MC 411122" });
    expect(customerOption({ id: "c", name: "TQL", mc_number: null, status: "active" })).toEqual({ value: "c", label: "TQL" });
  });

  it("activeFirst: active (or unknown) rows first, each group in its own order", () => {
    const rows = [
      { id: "a", status: "suspended" },
      { id: "b" },
      { id: "c", status: "active" },
      { id: "e", status: "pre_hire" },
      { id: "f", status: "active" },
    ];
    expect(activeFirst(rows).map((r) => r.id)).toEqual(["b", "c", "f", "a", "e"]);
  });

  it("the client filter still matches on the name or the number", () => {
    const opts = activeFirst([
      { id: "1", unit_number: "1041", holder_name: null, status: "out_of_service" },
      { id: "2", unit_number: "1042", holder_name: null, status: "active" },
    ]).map((u) => unitOption(u));
    expect(filterOptions(opts, "104").map((o) => o.label)).toEqual(["1042", "1041"]);
    expect(filterOptions(opts, "1041").map((o) => o.value)).toEqual(["1"]);
    expect(filterOptions([driverOption(d("suspended"))], "marcus").map((o) => o.value)).toEqual(["d"]);
  });
});

// ── Fix wave W2, item 4: an empty room explains itself ──
describe("pickerEmpties", () => {
  const all = { customers: true, places: true, drivers: true, trucks: true, trailers: true };
  const none = { customers: false, places: false, drivers: false, trucks: false, trailers: false };

  it("a room without customers or places: the sentence, a link for whoever may add one, and that the form is not kept", () => {
    const e = pickerEmpties({ hasCustomers: false, hasPlaces: false, canCreate: all });
    expect(e.customer).toEqual({ text: "No customers yet.", under: { label: "Customers", href: "/customers?new=1" }, note: "Your entries here are not kept." });
    expect(e.place).toEqual({ text: "No places yet.", under: { label: "Places", href: "/places?new=1" }, note: "Your entries here are not kept." });
  });

  it("no link (and no note) for a user who may not add one", () => {
    const e = pickerEmpties({ hasCustomers: false, hasPlaces: false, canCreate: none });
    expect(e.customer).toEqual({ text: "No customers yet." });
    expect(e.driver).toEqual({ text: "No drivers yet." });
  });

  it("customers and places that exist: no empty state (the search says No matches as before)", () => {
    const e = pickerEmpties({ hasCustomers: true, hasPlaces: true, canCreate: all });
    expect(e.customer).toBeUndefined();
    expect(e.place).toBeUndefined();
  });

  it("crew pickers carry theirs always: a fixed list shows it only while it is empty", () => {
    const e = pickerEmpties({ hasCustomers: true, hasPlaces: true, canCreate: { ...none, trucks: true } });
    expect(e.driver).toEqual({ text: "No drivers yet." });
    expect(e.truck).toEqual({ text: "No trucks yet.", under: { label: "Trucks", href: "/trucks?new=1" }, note: "Your entries here are not kept." });
    expect(e.trailer).toEqual({ text: "No trailers yet." });
  });
});

// ── Fix wave D (D-1, D-2): papers and other loads in the crew pickers ──
describe("expired papers and other loads in the crew pickers", () => {
  const base = { id: "d", name: "Victor Okafor", driver_number: "D-104", truck_id: null, trailer_id: null };
  const on16 = { id: "l16", load_number: "2611-00016", status: "loaded" as const };
  const on21 = { id: "l21", load_number: "2611-00021", status: "assigned" as const };

  it("a driver on another load carries its number and status in words, in the label", () => {
    expect(driverOption({ ...base, status: "active", busy: [on16] })).toEqual({ value: "d", label: "Victor Okafor · on 2611-00016 · loaded", detail: "D-104" });
  });

  it("several other loads: up to three by number (under-way ones first, as the server sends them), then 'and N more'", () => {
    expect(driverOption({ ...base, busy: [on16, on21] }).label).toBe("Victor Okafor · on 2611-00016 · loaded, 2611-00021 · assigned");
    expect(busyNote([on16, on21, { ...on21, id: "l22", load_number: "2611-00022" }])).toBe("on 2611-00016 · loaded, 2611-00021 · assigned, 2611-00022 · assigned");
    const four = [on16, on21, { ...on21, id: "l22", load_number: "2611-00022" }, { ...on21, id: "l23", load_number: "2611-00023" }];
    expect(busyNote(four)).toBe("on 2611-00016 · loaded, 2611-00021 · assigned, 2611-00022 · assigned and 1 more");
  });

  it("an expired CDL or medical card follows the status, before the other load", () => {
    expect(driverOption({ ...base, status: "pre_hire", expired: ["cdl", "medical_card"], busy: [on21] }).label).toBe(
      "Victor Okafor · pre-hire · CDL expired · medical card expired · on 2611-00021 · assigned",
    );
  });

  it("a unit with an expired inspection or registration, and on another load; the holder stays the detail", () => {
    // Blocked: the reason is said once, under the unit; the label keeps the rest.
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: "Victor Okafor", status: "active", expired: ["inspection"], busy: [on16] })).toEqual({
      value: "t",
      label: "1034 · on 2611-00016 · loaded",
      detail: "Victor Okafor",
      blocked: "Can't assign: annual inspection expired",
    });
    // Decision 11: the status blocks first; the expired paper is not the reason and stays.
    expect(unitOption({ id: "r", unit_number: "27724", holder_name: null, status: "out_of_service", expired: ["registration"] })).toEqual({ value: "r", label: "27724 · registration expired", blocked: "Can't assign: out of service" });
    // Both expired: the inspection is the reason; the registration stays in the label.
    expect(unitOption({ id: "b", unit_number: "1035", holder_name: null, expired: ["inspection", "registration"] })).toEqual({ value: "b", label: "1035 · registration expired", blocked: "Can't assign: annual inspection expired" });
    // The load's own unit is not blocked: its label keeps every paper (the card's warning).
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, expired: ["inspection"] }, "t")).toEqual({ value: "t", label: "1034 · inspection expired" });
  });

  it("a blocked driver: the reason once, under the name; what is not the reason stays in the label", () => {
    expect(driverOption({ ...base, status: "active", expired: ["cdl"] })).toEqual({ value: "d", label: "Victor Okafor", detail: "D-104", blocked: "Can't assign: CDL expired" });
    expect(driverOption({ ...base, status: "active", expired: ["medical_card"], busy: [on21] })).toEqual({
      value: "d",
      label: "Victor Okafor · on 2611-00021 · assigned",
      detail: "D-104",
      blocked: "Can't assign: medical card expired",
    });
    // CDL is the reason; the medical card stays.
    expect(driverOption({ ...base, status: "active", expired: ["cdl", "medical_card"] }).label).toBe("Victor Okafor · medical card expired");
    // Not active: the status says which (suspended, pre-hire); an expired paper is not the reason and stays.
    expect(driverOption({ ...base, status: "suspended", expired: ["cdl"] })).toEqual({ value: "d", label: "Victor Okafor · suspended · CDL expired", detail: "D-104", blocked: "Can't assign: not active" });
    // Terminated: the reason is the status.
    expect(driverOption({ ...base, status: "terminated" })).toEqual({ value: "d", label: "Victor Okafor", detail: "D-104", blocked: "Can't assign: terminated" });
    // The load's own driver is never judged: the label keeps it all.
    expect(driverOption({ ...base, status: "active", expired: ["cdl"] }, "d")).toEqual({ value: "d", label: "Victor Okafor · CDL expired", detail: "D-104" });
  });

  it("company rules: what the server refuses is not choosable, except the load's own driver or unit", () => {
    expect(driverOption({ ...base, status: "active", expired: ["cdl"] }).blocked).toBe("Can't assign: CDL expired");
    expect(driverOption({ ...base, status: "active", expired: ["medical_card"] }).blocked).toBe("Can't assign: medical card expired");
    expect(driverOption({ ...base, status: "lead" }).blocked).toBe("Can't assign: not active");
    expect(driverOption({ ...base, status: "active", expired: ["cdl"] }, "d").blocked).toBeUndefined();
    expect(driverOption({ ...base, status: "active", expired: ["cdl"] }, "other").blocked).toBe("Can't assign: CDL expired");
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, expired: ["registration"] }).blocked).toBe("Can't assign: registration expired");
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, expired: ["registration"] }, "t").blocked).toBeUndefined();
    // Decision 11 with 0029: out of service, inactive or for sale block either kind; on hold, needs repair and an open repair do not.
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, status: "out_of_service", in_repair: true }).blocked).toBe("Can't assign: out of service");
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, status: "for_sale" }, null, "truck").blocked).toBe("Can't assign: for sale");
    expect(unitOption({ id: "r", unit_number: "27731", holder_name: null, status: "inactive" }, null, "trailer").blocked).toBe("Can't assign: inactive");
    expect(unitOption({ id: "r", unit_number: "27731", holder_name: null, status: "for_sale" }, null, "trailer").blocked).toBe("Can't assign: for sale");
    expect(unitOption({ id: "t", unit_number: "1045", holder_name: null, status: "inactive" }, null, "truck").blocked).toBe("Can't assign: inactive");
    expect(unitOption({ id: "r", unit_number: "27735", holder_name: null, status: "out_of_service" }, null, "trailer").blocked).toBe("Can't assign: out of service");
    expect(unitOption({ id: "t", unit_number: "1045", holder_name: null, status: "inactive" }, "t", "truck").blocked).toBeUndefined();
    expect(unitOption({ id: "t", unit_number: "1043", holder_name: null, status: "on_hold", in_repair: true }, null, "truck").blocked).toBeUndefined();
    // The load's own unit is never judged.
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, status: "out_of_service" }, "t", "truck").blocked).toBeUndefined();
    expect(driverOption({ ...base, status: "active", busy: [on16] }).blocked).toBeUndefined();
  });

  it("nothing is added without papers or other loads, or for malformed values", () => {
    expect(driverOption({ ...base, expired: [], busy: [] }).label).toBe("Victor Okafor");
    expect(expiredNote(["cdl", "medical_card"], "cdl")).toBe("medical card expired");
    expect(expiredNote(["cdl"], "cdl")).toBeNull();
    expect(expiredNote(undefined)).toBeNull();
    expect(expiredNote(["passport"])).toBeNull();
    expect(busyNote(null)).toBeNull();
    expect(busyNote([{ id: 1 }])).toBeNull();
    expect(loadStatusWords("en_route_to_receiver")).toBe("en route to receiver");
  });

  it("the client filter still matches the name of a busy driver", () => {
    expect(filterOptions([driverOption({ ...base, busy: [on16] })], "okafor").map((o) => o.value)).toEqual(["d"]);
  });
});

// ── Safety (Phase 7): the Safety papers past their date, after master data's ──
describe("Safety papers in the pickers", () => {
  it("a driver's and a unit's expired Safety papers follow their own papers, before the other load", () => {
    const d = { id: "d", name: "Victor Okafor", driver_number: "D-104", truck_id: null, trailer_id: null, status: "active" as const };
    // The load's own driver (not blocked, so the CDL stays in the label).
    expect(driverOption({ ...d, expired: ["cdl"], compliance_expired: [{ kind: "mvr", title: null }], busy: [] } as Parameters<typeof driverOption>[0], "d").label).toBe(
      "Victor Okafor · CDL expired · MVR expired",
    );
    // Blocked for the CDL: the reason is under the name, the Safety paper stays a warning.
    expect(driverOption({ ...d, expired: ["cdl"], compliance_expired: [{ kind: "mvr", title: null }], busy: [] } as Parameters<typeof driverOption>[0]).label).toBe("Victor Okafor · MVR expired");
    expect(unitOption({ id: "t", unit_number: "1034", holder_name: null, status: "active", compliance_expired: [{ kind: "other", title: "Oversize permit" }, { kind: "insurance", title: null }] } as Parameters<typeof unitOption>[0]).label).toBe(
      "1034 · Oversize permit expired · insurance expired",
    );
  });

  it("malformed values add nothing", () => {
    expect(complianceExpiredNote(null)).toBeNull();
    expect(complianceExpiredNote([{ title: "x" }, 3])).toBeNull();
  });
});
// ── end Safety ──
// ── Maintenance (Phase 8): load_form_options' in_repair ──
describe("unitOption: an open repair", () => {
  it("is marked last, after the status, papers and other load", () => {
    // Decision 11: an open repair is the option's warning (with its problem when sent), not a label mark.
    expect(unitOption({ id: "1", unit_number: "1036", holder_name: "Kevin Brandt", in_repair: true })).toMatchObject({ label: "1036", tone: "warn", warning: "In repair" });
    expect(unitOption({ id: "1", unit_number: "1036", holder_name: "Kevin Brandt", in_repair: true, repair_problem: "Air leak at the left brake chamber" }).warning).toBe("In repair: Air leak at the left brake chamber");
    // The load's own unit (not blocked): every mark in its order.
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: null, status: "needs_repair", expired: ["inspection"], in_repair: true }, "1")).toMatchObject({ label: "1041 · inspection expired", warning: "In repair" });
    // Blocked for the inspection: said once, in the reason.
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: null, status: "needs_repair", expired: ["inspection"], in_repair: true }).label).toBe("1041 · in repair");
    // QA ops: "needs repair" and an open repair are one fact, said once ("in repair"); another status stays.
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: null, status: "needs_repair" })).toMatchObject({ label: "1041", warning: "Needs repair" });
    // Blocked: no warning; the repair stays a mark after the rest.
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: null, status: "out_of_service", in_repair: true })).toMatchObject({ label: "1041 · in repair", blocked: "Can't assign: out of service" });
    expect(unitOption({ id: "1", unit_number: "1036", holder_name: null, in_repair: false }).label).toBe("1036");
  });
});

describe("withoutBusyOn (trips, 0046)", () => {
  it("a load of the same trip does not make a driver, truck or trailer busy; other loads still do", async () => {
    const { withoutBusyOn } = await import("./pickers");
    const mate = { id: "L2", load_number: "2612-00002", status: "assigned" as const };
    const other = { id: "L9", load_number: "2612-00009", status: "loaded" as const };
    const options: LoadFormOptions = {
      drivers: [{ id: "d1", name: "Ann Lee", driver_number: "D1", truck_id: null, trailer_id: null, busy: [mate, other] }],
      trucks: [{ id: "t1", unit_number: "1031", holder_name: null, last_drop: null, busy: [mate] }],
      trailers: [{ id: "r1", unit_number: "5301", holder_name: null }],
      members: [],
    };
    const out = withoutBusyOn(options, ["L1", "L2"]);
    expect(out.drivers[0].busy).toEqual([other]);
    expect(out.trucks[0].busy).toEqual([]);
    expect(out.trailers[0].busy).toBeUndefined();
    expect(withoutBusyOn(options, [])).toBe(options);
  });
});

describe("customerOption: risk lines (0049)", () => {
  it("carries the warning lines and shows the first in the list", () => {
    const o = customerOption({ id: "c", name: "TQL", mc_number: null, status: "active", credit_status: "declined", factoring_status: "unknown", rating: 1, credit_limit_cents: null, open_cents: 0 });
    expect(o.warning).toBe("Credit declined · Rated 1 of 5");
    expect(o.data).toEqual({ risk: ["Credit declined", "Rated 1 of 5"] });
  });
  it("carries nothing for a broker in good standing or without the fields", () => {
    const o = customerOption({ id: "c", name: "TQL", mc_number: null, status: "active", credit_status: "approved", factoring_status: "approved", rating: 5, credit_limit_cents: 100000, open_cents: 100000 });
    expect(o.warning).toBeUndefined();
    expect(o.data).toBeUndefined();
    expect(customerOption({ id: "c", name: "TQL", mc_number: null })).toEqual({ value: "c", label: "TQL" });
  });
});
