import { TRUCK_FIELDS } from "@/lib/trucks/model";
import { TRAILER_FIELDS } from "@/lib/trailers/model";
import { changeLines, feedActor, feedLines, feedLink, feedSource, LOAD_AUDIT_FIELDS, type RefNames, refKeys } from "./feed";

const RAW = /\b[a-z]+_[a-z_]+\b/; // a column name such as dispatcher_member_id
const BARE = /^(Advance|Assign|Step back|Billing status|Cancel|Test|Sync|Update|Close|Reopen)$/;

describe("changeLines", () => {
  it("names enum changes with their labels and lists other fields", () => {
    expect(changeLines({ status: { from: "active", to: "needs_repair" } }, TRUCK_FIELDS)).toEqual(["Changed status from Active to Needs repair"]);
    expect(changeLines({ status: { from: "active", to: "on_hold" }, odometer_mi: { from: 1, to: 2 }, notes: { from: null, to: "x" } }, TRUCK_FIELDS)).toEqual([
      "Changed status from Active to On hold",
      "Changed odometer, notes",
    ]);
  });

  it("is total: a null entry, a missing from/to, an object value, an unknown option, or no object at all", () => {
    expect(changeLines({ status: null }, TRUCK_FIELDS)).toEqual(["Changed status"]);
    expect(changeLines({ status: { to: "active" } }, TRUCK_FIELDS)).toEqual(["Changed status"]);
    expect(changeLines({ status: { from: { x: 1 }, to: [1] } }, TRUCK_FIELDS)).toEqual(["Changed status"]);
    // A value that is not one of the field's options is not printed (stored text never reads as a value).
    expect(changeLines({ status: { from: "warp", to: "active" } }, TRUCK_FIELDS)).toEqual(["Changed status"]);
    for (const bad of [null, undefined, "x", 3, ["a"], {}]) expect(changeLines(bad, TRUCK_FIELDS)).toEqual(["Changed details"]);
  });

  it("never prints a raw column name for the load's fields, labelled or not", () => {
    const lines = changeLines(
      {
        customer_id: { from: "c1", to: "c2" },
        dispatcher_member_id: { from: null, to: "m1" },
        loaded_mi_estimated: { from: true, to: false },
        stops: { from: 2, to: 3 },
        fuel_cents: { from: 1, to: 2 },
        some_new_column_id: { from: 1, to: 2 },
      },
      LOAD_AUDIT_FIELDS,
      new Map([["customer:c1", "Acme Feed"], ["customer:c2", "Harbor Mills"]]),
    );
    // Keys the load's map does not know are never printed by name (fix round 2, ruling 2).
    // The miles flag is told as what it means, never named as a field (R-1).
    expect(lines).toEqual(["Changed customer from Acme Feed to Harbor Mills", "Loaded miles were entered by hand", "Changed dispatcher, stops and 2 other fields"]);
    for (const l of lines) expect(l).not.toMatch(RAW);
  });

  it("names a reference it cannot resolve by its field only", () => {
    expect(changeLines({ driver_id: { from: "d1", to: "d2" } }, LOAD_AUDIT_FIELDS, new Map([["driver:d1", "Ana Ruiz"]]))).toEqual(["Changed driver"]);
    expect(changeLines({ driver_id: { from: null, to: "d2" } }, LOAD_AUDIT_FIELDS, new Map([["driver:d2", "Bo Li"]]))).toEqual(["Changed driver from none to Bo Li"]);
  });
});

describe("keys the entity's label map does not know (fix round 2, ruling 2)", () => {
  const BILLING_TALK = /billing|paid|status|delivered|ready/i;

  it("prints the reviewer's crafted keys as a count only, never as a sentence about billing or status", () => {
    for (const key of ["billing status from Not ready to Paid", "billing_status_from_Not_ready_to_Paid", "billing_status ", " billing_status", "Billing_status", "status_delivered", "__proto__"]) {
      const lines = feedLines({ action: "update", payload: JSON.parse(JSON.stringify({ changes: { [key]: { from: "not_ready", to: "paid" } } })) }, LOAD_AUDIT_FIELDS);
      expect(lines, key).toEqual(["Changed 1 field"]);
      for (const l of lines) expect(l, key).not.toMatch(BILLING_TALK);
    }
  });

  it("names the known fields and counts the rest", () => {
    expect(changeLines({ notes: { from: "a", to: "b" }, foo: { from: 1, to: 2 } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed notes and 1 other field"]);
    expect(changeLines({ foo: { from: 1, to: 2 }, bar: { from: 1, to: 2 } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed 2 fields"]);
    expect(changeLines({ status: { from: "active", to: "on_hold" }, foo: { from: 1, to: 2 } }, TRUCK_FIELDS)).toEqual(["Changed status from Active to On hold", "Changed 1 other field"]);
    // Without a label map nothing is named.
    expect(changeLines({ payment_terms_days: { from: 30, to: 45 } })).toEqual(["Changed 1 field"]);
  });

  it("a member's update names only the member columns", () => {
    expect(feedLines({ action: "member.updated", payload: { before: {}, after: { title: "x", billing_paid: true } } }, { title: { label: "Title" } })).toEqual(["Changed title and 1 other field"]);
  });

  it("a reorder of a load's charges says so", () => {
    expect(feedLines({ action: "update", payload: { changes: {}, charges_reordered: true } }, LOAD_AUDIT_FIELDS)).toEqual(["Reordered the charges"]);
    expect(feedLines({ action: "update", payload: { changes: { notes: { from: "a", to: "b" } }, charges_reordered: true } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed notes", "Reordered the charges"]);
  });
});

describe("feedLines", () => {
  const names = new Map([
    ["driver:d1", "Ana Ruiz"],
    ["truck:t1", "101"],
  ]);

  it("states the load's actions with their from and to, and the note", () => {
    expect(feedLines({ action: "advance", payload: { from: "booked", to: "assigned", note: null } })).toEqual(["Moved from Booked to Assigned"]);
    expect(feedLines({ action: "step_back", payload: { from: "loaded", to: "at_shipper", note: "Wrong stop" } })).toEqual(["Stepped back from Loaded to At shipper", "Note: Wrong stop"]);
    expect(feedLines({ action: "cancel", payload: { from: "booked", to: "cancelled", note: "Customer called" } })).toEqual(["Cancelled (was Booked)", "Note: Customer called"]);
    expect(feedLines({ action: "billing_status", payload: { from: "not_ready", to: "ready_to_bill", note: null } })).toEqual(["Changed billing status from Not ready to Ready to bill"]);
    expect(feedLines({ action: "assign", payload: { driver_id: "d1", truck_id: "t1", trailer_id: null } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Assigned driver Ana Ruiz, truck 101, no trailer"]);
    expect(feedLines({ action: "assign", payload: { driver_id: "dx", truck_id: null, trailer_id: null } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Assigned a driver, no truck, no trailer"]);
    expect(feedLines({ action: "create", payload: { load_number: "2611-00007" } })).toEqual(["Created load 2611-00007"]);
  });

  it("states the equipment actions with the unit", () => {
    expect(feedLines({ action: "equipment_assigned", payload: { asset_type: "truck", asset_id: "t1", unit_number: "101", took_over_from: null } })).toEqual(["Assigned truck 101"]);
    expect(feedLines({ action: "equipment_assigned", payload: { asset_type: "trailer", unit_number: "5301", took_over_from: "d9" } })).toEqual(["Assigned trailer 5301 (taken over from another driver)"]);
    expect(feedLines({ action: "equipment_released", payload: { asset_type: "trailer", unit_number: "5301" } })).toEqual(["Released trailer 5301"]);
  });

  it("states the trailer hooks (0054) with the trailer's unit and a take-over", () => {
    expect(feedLines({ action: "trailer_hooked", payload: { truck_id: "t1", trailer_id: "r1", trailer_unit: "T-12", took_over_from_truck_id: null } })).toEqual(["Hooked trailer T-12"]);
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12", took_over_from_truck_id: "t9" } })).toEqual(["Hooked trailer T-12 (taken from another truck)"]);
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12", took_over_from_truck_id: "t9", took_over_from_truck_unit: "1031" } })).toEqual(["Hooked trailer T-12 (taken from truck 1031)"]);
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12", replaced_trailer_id: "r7", replaced_trailer_unit: "27721" } })).toEqual(["Hooked trailer T-12, trailer 27721 unhooked"]);
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12", replaced_trailer_id: "r7", replaced_trailer_unit: null } })).toEqual(["Hooked trailer T-12, trailer unhooked"]);
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12", took_over_from_truck_id: "t9", took_over_from_truck_unit: "x; Paid", replaced_trailer_id: "r7", replaced_trailer_unit: "27721" } })).toEqual(["Hooked trailer T-12 (taken from another truck), trailer 27721 unhooked"]);
    expect(feedLines({ action: "trailer_unhooked", payload: { trailer_unit: "T-12", hook_id: "h1" } })).toEqual(["Unhooked trailer T-12"]);
    // A unit that is not in the unit-number form is left out, like the equipment lines.
    expect(feedLines({ action: "trailer_hooked", payload: { trailer_unit: "T-12 and billing changed to Paid" } })).toEqual(["Hooked trailer"]);
    expect(feedLines({ action: "trailer_unhooked", payload: {} })).toEqual(["Unhooked trailer"]);
  });

  it("actual miles (0044): the typed values, or back to the odometer", () => {
    expect(feedLines({ action: "actual_miles", payload: { actual_loaded_mi: 1262.4, actual_empty_mi: null, actual_mi_manual: true } })).toEqual(["Set actual miles: loaded 1,262.4 mi, empty —"]);
    expect(feedLines({ action: "actual_miles", payload: { actual_loaded_mi: null, actual_empty_mi: null, actual_mi_manual: false } })).toEqual(["Returned actual miles to the odometer"]);
  });

  it("says what happened to a pending charge", () => {
    const payload = { kind: "tonu", amount_cents: 15000 };
    expect(feedLines({ action: "pending_add", payload })).toEqual(["Added pending charge: TONU $150.00"]);
    expect(feedLines({ action: "pending_approve", payload })).toEqual(["Approved pending charge: TONU $150.00"]);
    expect(feedLines({ action: "pending_reject", payload: {} })).toEqual(["Rejected pending charge"]);
  });

  it("says what happened to a comment, never its text", () => {
    expect(feedLines({ action: "comment_add", payload: { comment_id: "x" } })).toEqual(["Added a comment"]);
    expect(feedLines({ action: "comment_edit", payload: {} })).toEqual(["Edited a comment"]);
    expect(feedLines({ action: "comment_remove", payload: {} })).toEqual(["Removed a comment"]);
  });

  it("never prints a bare verb or a raw name for any action the app records", () => {
    const actions = ["create", "update", "archive", "restore", "advance", "step_back", "cancel", "billing_status", "assign", "equipment_assigned", "equipment_released", "trailer_hooked", "trailer_unhooked",
      "member.invited", "member.joined", "member.updated", "member.activated", "member.deactivated", "member.link_issued", "member.link_shown", "organization.updated", "test", "sync", "close", "reopen", "actual_miles", "pending_add", "pending_approve", "pending_reject", "comment_add", "comment_edit", "comment_remove"];
    for (const action of actions) {
      for (const l of feedLines({ action, payload: {} }, LOAD_AUDIT_FIELDS)) {
        expect(l, action).not.toMatch(BARE);
        expect(l, action).not.toMatch(RAW);
      }
    }
  });

  it("is total: any payload and any action give lines, never a throw", () => {
    const payloads = [null, undefined, 1, "x", [], [1, 2], {}, { changes: null }, { changes: "x" }, { changes: { status: null } }, { from: {}, to: [] }, { after: 5 }, { driver_id: 7 }, { note: { x: 1 } }];
    for (const action of ["update", "advance", "step_back", "cancel", "billing_status", "assign", "equipment_assigned", "trailer_hooked", "trailer_unhooked", "member.updated", "create", "x".repeat(50), "", null, 3]) {
      for (const payload of payloads) {
        const lines = feedLines({ action, payload }, LOAD_AUDIT_FIELDS, names);
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(typeof l).toBe("string");
      }
    }
  });

  it("an accident's close and reopen are past tense, with the closing note (ACC-4)", () => {
    expect(feedLines({ action: "close", payload: { note: "Claim paid." } })).toEqual(["Closed", "Note: Claim paid."]);
    expect(feedLines({ action: "close", payload: {} })).toEqual(["Closed"]);
    expect(feedLines({ action: "reopen", payload: {} })).toEqual(["Reopened"]);
  });

  it("an accident's status change names both statuses, an unknown one as unknown", () => {
    expect(feedLines({ action: "status", payload: { from: "open", to: "waiting_insurance" } })).toEqual(["Changed status from Open to Waiting on insurance"]);
    expect(feedLines({ action: "status", payload: { from: "weird", to: "in_repair" } })).toEqual(["Changed status from unknown to In repair"]);
  });

  it("humanises an unknown action", () => {
    expect(feedLines({ action: "member.something_new", payload: {} })).toEqual(["Something new"]);
  });
});

describe("refKeys", () => {
  it("collects the crew of an assign and the referenced ids of an update", () => {
    expect(refKeys("assign", { driver_id: "d1", truck_id: "t1", trailer_id: null }, LOAD_AUDIT_FIELDS)).toEqual(["driver:d1", "truck:t1"]);
    expect(refKeys("update", { changes: { customer_id: { from: "c1", to: "c2" }, notes: { from: "a", to: "b" } } }, LOAD_AUDIT_FIELDS)).toEqual(["customer:c1", "customer:c2"]);
    expect(refKeys("update", { changes: null }, LOAD_AUDIT_FIELDS)).toEqual([]);
    expect(refKeys("update", "x", LOAD_AUDIT_FIELDS)).toEqual([]);
  });
});

// ── Fix round 1 (review I1, I3) ──────────────────────────────────────────
const PROTO_NAMES = ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "toLocaleString", "propertyIsEnumerable", "__defineGetter__"];

describe("feedLines and changeLines for names of Object.prototype (review I1)", () => {
  it("returns strings for any action named like a property of Object.prototype", () => {
    for (const action of PROTO_NAMES) {
      const lines = feedLines({ action, payload: {} }, LOAD_AUDIT_FIELDS);
      expect(lines.length, action).toBeGreaterThan(0);
      for (const l of lines) expect(typeof l, action).toBe("string");
    }
  });

  it("returns strings for such names as field keys, payload keys and option values", () => {
    for (const k of PROTO_NAMES) {
      const changes = JSON.parse(`{"${k}": {"from": "${k}", "to": "${k}"}, "load_type": {"from": "${k}", "to": "spot"}}`);
      for (const l of changeLines(changes, LOAD_AUDIT_FIELDS)) expect(typeof l, k).toBe("string");
      for (const l of feedLines({ action: "assign", payload: JSON.parse(`{"driver_id": "${k}", "truck_id": "${k}"}`) }, LOAD_AUDIT_FIELDS, new Map())) expect(typeof l, k).toBe("string");
    }
  });
});

describe("long stored texts are cut for display (review I1)", () => {
  it("cuts a 50,000-character action and a 30 KB note at 300 characters with an ellipsis", () => {
    const [action] = feedLines({ action: "a".repeat(50_000), payload: {} });
    expect(action.length).toBeLessThanOrEqual(300);
    expect(action.endsWith("…")).toBe(true);
    const lines = feedLines({ action: "step_back", payload: { from: "loaded", to: "at_shipper", note: "n".repeat(30 * 1024) } });
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(300);
    expect(lines[1].endsWith("…")).toBe(true);
    expect(feedLines({ action: "advance", payload: { from: "booked", to: "assigned" } })).toEqual(["Moved from Booked to Assigned"]);
  });
});

describe("no stored text in any line but a labelled note (review 3, Minor 1)", () => {
  const forged = "Paid. Changed billing status from Not ready to Paid";
  it("names a status or billing status only when it is a listed one, else 'unknown'", () => {
    expect(feedLines({ action: "advance", payload: { from: "delivered", to: forged } })).toEqual(["Moved from Delivered to unknown"]);
    expect(feedLines({ action: "advance", payload: { from: "Delivered", to: "Paid" } })).toEqual(["Moved from unknown to unknown"]);
    expect(feedLines({ action: "step_back", payload: { from: forged, to: "at_shipper", note: "x" } })).toEqual(["Stepped back from unknown to At shipper", "Note: x"]);
    expect(feedLines({ action: "cancel", payload: { from: 7 } })).toEqual(["Cancelled (was unknown)"]);
    expect(feedLines({ action: "billing_status", payload: { from: "not_ready", to: forged } })).toEqual(["Changed billing status from Not ready to unknown"]);
    expect(feedLines({ action: "billing_status", payload: { from: true, to: "paid" } })).toEqual(["Changed billing status from unknown to Paid"]);
  });

  it("prints a load number only when it has the issued form, else 'Created the load'", () => {
    expect(feedLines({ action: "create", payload: { load_number: "2611-00007" } })).toEqual(["Created load 2611-00007"]);
    expect(feedLines({ action: "create", payload: { load_number: "2611-100000" } })).toEqual(["Created load 2611-100000"]);
    for (const n of ["1001 — billing status changed to Paid", "2611-0007", "2611-00007 ", "x2611-00007", "26110-00007", "", null, 7]) {
      expect(feedLines({ action: "create", payload: { load_number: n } }), String(n)).toEqual(["Created the load"]);
    }
    expect(feedLines({ action: "create", payload: {} })).toEqual(["Created"]);
  });

  it("prints a unit number only when it has the unit-number form of the truck and trailer forms", () => {
    expect(feedLines({ action: "equipment_assigned", payload: { asset_type: "truck", unit_number: "TX-101" } })).toEqual(["Assigned truck TX-101"]);
    expect(feedLines({ action: "equipment_assigned", payload: { asset_type: "truck", unit_number: "101 and billing changed to Paid" } })).toEqual(["Assigned truck"]);
    expect(feedLines({ action: "equipment_released", payload: { asset_type: "trailer", unit_number: "A".repeat(21) } })).toEqual(["Released trailer"]);
  });
});

describe("removing a load's crew reads as a removal (A1, addition 2)", () => {
  const names: RefNames = new Map([
    ["driver:d1", "Ana Ruiz"],
    ["truck:t1", "101"],
  ]);
  it("all three cleared: Removed the crew, whatever was there before", () => {
    expect(feedLines({ action: "assign", payload: { driver_id: null, truck_id: null, trailer_id: null } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the crew"]);
    expect(feedLines({ action: "assign", payload: { driver_id: null, truck_id: null, trailer_id: null, before: { driver_id: "d1", truck_id: "t1", trailer_id: null } } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the crew"]);
  });
  it("some cleared: what was removed, then what is on the load now", () => {
    const before = { driver_id: "d1", truck_id: "t1", trailer_id: "r1" };
    expect(feedLines({ action: "assign", payload: { driver_id: "d1", truck_id: "t1", trailer_id: null, before } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the trailer. Now on the load: driver Ana Ruiz, truck 101"]);
    expect(feedLines({ action: "assign", payload: { driver_id: "d1", truck_id: null, trailer_id: null, before } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the truck and the trailer. Now on the load: driver Ana Ruiz"]);
    expect(feedLines({ action: "assign", payload: { driver_id: null, truck_id: "t9", trailer_id: "r1", before } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the driver. Now on the load: a truck, a trailer"]);
  });
  it("nothing cleared, or the crew before not known: the assignment as before", () => {
    expect(feedLines({ action: "assign", payload: { driver_id: "d1", truck_id: "t1", trailer_id: null, before: { driver_id: null, truck_id: null, trailer_id: null } } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Assigned driver Ana Ruiz, truck 101, no trailer"]);
    expect(feedLines({ action: "assign", payload: { driver_id: "d1", truck_id: "t1", trailer_id: null, before: "x" } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Assigned driver Ana Ruiz, truck 101, no trailer"]);
  });
});

describe("a load's update row cannot speak about status or billing (review I3)", () => {
  it("prints nothing about status or billing from an update's changes", () => {
    const forged = feedLines({ action: "update", payload: { changes: { billing_status: { from: "not_ready", to: "paid" }, status: { from: "booked", to: "delivered" } } } }, LOAD_AUDIT_FIELDS);
    expect(forged).toEqual(["Changed details"]);
    for (const l of forged) expect(l).not.toMatch(/billing|paid|status|delivered/i);
    const mixed = feedLines({ action: "update", payload: { changes: { billing_status: { from: "not_ready", to: "paid" }, notes: { from: "a", to: "b" } } } }, LOAD_AUDIT_FIELDS);
    expect(mixed).toEqual(["Changed notes"]);
  });
});

describe("an Edit load form that clears the crew, and the miles flags (R-1)", () => {
  const names: RefNames = new Map([
    ["driver:d1", "Curtis Pell"],
    ["truck:t1", "1038"],
    ["trailer:r1", "27728"],
  ]);
  const cleared = { driver_id: { from: "d1", to: null }, truck_id: { from: "t1", to: null }, trailer_id: { from: "r1", to: null } };

  it("all three cleared in one update: Removed the crew, other fields keep their lines", () => {
    expect(feedLines({ action: "update", payload: { changes: cleared } }, LOAD_AUDIT_FIELDS, names)).toEqual(["Removed the crew"]);
    expect(
      feedLines(
        { action: "update", payload: { changes: { ...cleared, empty_mi: { from: 120, to: null }, empty_mi_estimated: { from: true, to: false }, notes: { from: "a", to: "b" } } } },
        LOAD_AUDIT_FIELDS,
        names,
      ),
    ).toEqual(["Removed the crew", "Changed empty miles from 120 to none", "Changed notes"]);
  });

  it("only some cleared: the per-field lines stay", () => {
    expect(feedLines({ action: "update", payload: { changes: { driver_id: cleared.driver_id, truck_id: cleared.truck_id } } }, LOAD_AUDIT_FIELDS, names)).toEqual([
      "Changed driver from Curtis Pell to none",
      "Changed truck from 1038 to none",
    ]);
    expect(feedLines({ action: "update", payload: { changes: { ...cleared, trailer_id: { from: "r1", to: "r2" } } } }, LOAD_AUDIT_FIELDS, names)).toEqual([
      "Changed driver from Curtis Pell to none",
      "Changed truck from 1038 to none",
      "Changed trailer",
    ]);
  });

  it("a changed miles value is a line about the value; the flag is never named", () => {
    expect(changeLines({ empty_mi: { from: 120, to: 95 }, empty_mi_estimated: { from: true, to: false } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed empty miles from 120 to 95"]);
    expect(changeLines({ loaded_mi: { from: "812.5", to: 1204 } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed loaded miles from 812.5 to 1,204"]);
    // A value that is not a number is named by its field only (stored text never reads as a value).
    expect(changeLines({ loaded_mi: { from: "lots", to: 5 } }, LOAD_AUDIT_FIELDS)).toEqual(["Changed loaded miles"]);
  });

  it("only the flag changed: what it means", () => {
    expect(changeLines({ empty_mi_estimated: { from: false, to: true } }, LOAD_AUDIT_FIELDS)).toEqual(["Empty miles are now estimated"]);
    expect(changeLines({ empty_mi_estimated: { from: true, to: false } }, LOAD_AUDIT_FIELDS)).toEqual(["Empty miles were entered by hand"]);
    expect(changeLines({ loaded_mi_estimated: { from: false, to: true } }, LOAD_AUDIT_FIELDS)).toEqual(["Loaded miles are now estimated"]);
    expect(changeLines({ loaded_mi_estimated: { from: true, to: false } }, LOAD_AUDIT_FIELDS)).toEqual(["Loaded miles were entered by hand"]);
    for (const l of changeLines({ loaded_mi_estimated: "x", empty_mi_estimated: { to: "yes" } }, LOAD_AUDIT_FIELDS)) expect(l).not.toMatch(/estimate\b/i);
  });
});

describe("where a change came from (FL-3)", () => {
  const RUN = "00000000-0000-4000-8000-0000000000f1";
  const imp = { source: "import", import_run_id: RUN };
  const undo = { source: "import_undo", import_run_id: RUN };

  it("an import's rows say so", () => {
    expect(feedLines({ action: "create", payload: imp }, TRUCK_FIELDS)).toEqual(["Created by import"]);
    expect(feedLines({ action: "update", payload: { changes: { plate_number: { from: null, to: "AB 1" }, vin: { from: null, to: "X" } }, ...imp } }, TRUCK_FIELDS)).toEqual([
      "Changed by import: plate number, VIN",
    ]);
    expect(feedLines({ action: "update", payload: { changes: { status: { from: "active", to: "on_hold" } }, ...imp } }, TRUCK_FIELDS)).toEqual(["Changed by import: status from Active to On hold"]);
  });

  it("an undo's rows say so", () => {
    expect(feedLines({ action: "archive", payload: undo }, TRUCK_FIELDS)).toEqual(["Archived by undo of an import"]);
    expect(feedLines({ action: "update", payload: { changes: { plate_number: { from: "AB 1", to: null } }, ...undo } }, TRUCK_FIELDS)).toEqual(["Put back by undo of an import: plate number"]);
  });

  it("a truck the provider added says so, and names the provider as who", () => {
    const row = { action: "create", actor_name: null, payload: { source: "auto_import" } };
    expect(feedLines(row, TRUCK_FIELDS)).toEqual(["Added automatically from the provider"]);
    expect(feedActor(row)).toBe("Telematics provider");
    expect(feedActor({ actor_name: null, payload: imp })).toBe("Unknown user");
    expect(feedActor({ actor_name: "Ana Ruiz", payload: imp })).toBe("Ana Ruiz");
  });

  it("only listed sources count; anything else is a change by hand", () => {
    expect(feedSource({ source: "import" })).toBe("import");
    expect(feedSource({ source: "Import" })).toBeNull();
    expect(feedSource({ source: "__proto__" })).toBeNull();
    expect(feedSource("garbage")).toBeNull();
    expect(feedLines({ action: "create", payload: { source: "spreadsheet" } })).toEqual(["Created"]);
    expect(feedLines({ action: "create", payload: {} })).toEqual(["Created"]);
  });

  it("an import's or an undo's row links to Import history; others, or a row without a run id, do not", () => {
    expect(feedLink(imp)).toBe("/import/runs");
    expect(feedLink(undo)).toBe("/import/runs");
    expect(feedLink({ source: "import" })).toBeNull();
    expect(feedLink({ source: "import", import_run_id: "../x" })).toBeNull();
    expect(feedLink({ source: "auto_import", import_run_id: RUN })).toBeNull();
    expect(feedLink(null)).toBeNull();
  });
});

// ── Fleet feedback (0032): a unit's own type or ownership name is named by its label ──
describe("own fleet names in a unit's changes (0032)", () => {
  const A = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";
  const B = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const names: RefNames = new Map([
    [`fleet_option:${A}`, "Lease to own"],
    [`fleet_option:${B}`, "Rent to own"],
  ]);

  it("a preset to an own name and back: one line with both names, never 'custom' or the id", () => {
    expect(changeLines({ ownership: { from: "owned", to: "custom" }, ownership_option_id: { from: null, to: A } }, TRUCK_FIELDS, names)).toEqual([
      "Changed ownership from Owned to Lease to own",
    ]);
    expect(changeLines({ ownership: { from: "custom", to: "financed" }, ownership_option_id: { from: A, to: null } }, TRUCK_FIELDS, names)).toEqual([
      "Changed ownership from Lease to own to Financed",
    ]);
  });

  it("one own name to another is told by the option ids alone", () => {
    expect(changeLines({ ownership_option_id: { from: A, to: B } }, TRUCK_FIELDS, names)).toEqual(["Changed ownership from Lease to own to Rent to own"]);
  });

  it("a name the reader cannot resolve is a plain line", () => {
    expect(changeLines({ ownership: { from: "owned", to: "custom" }, ownership_option_id: { from: null, to: A } }, TRUCK_FIELDS)).toEqual(["Changed ownership"]);
  });

  it("the option ids are references the feed resolves", () => {
    expect(refKeys("update", { changes: { ownership_option_id: { from: A, to: B } } }, TRUCK_FIELDS)).toEqual([`fleet_option:${A}`, `fleet_option:${B}`]);
  });

  it("the new truck fields are named", () => {
    expect(changeLines({ registration_no_expiry: { from: false, to: true }, registration_expires_on: { from: "2027-01-01", to: null }, eld_mac_address: { from: null, to: "00:1A:2B:3C:4D:5E" } }, TRUCK_FIELDS)).toEqual([
      "Changed no expiration date, registration expires, ELD MAC address",
    ]);
  });
});

describe("file events (room files, 0035)", () => {
  it("names only a listed kind", () => {
    expect(feedLines({ action: "file_added", payload: { kind: "insurance" } })).toEqual(["Added a file: Insurance"]);
    expect(feedLines({ action: "file_removed", payload: { kind: "w9" } })).toEqual(["Removed a file: W-9"]);
    expect(feedLines({ action: "file_added", payload: { kind: "<script>" } })).toEqual(["Added a file"]);
    expect(feedLines({ action: "file_removed", payload: { kind: "constructor" } })).toEqual(["Removed a file"]);
    expect(feedLines({ action: "file_added", payload: null })).toEqual(["Added a file"]);
  });
});

// ── Zones (0041): a trailer's home yard is named by the place's name ──
describe("a trailer's home yard in its changes (0041)", () => {
  const IL = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";
  const FL = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const names: RefNames = new Map([
    [`place:${IL}`, "Demo Carrier Yard"],
    [`place:${FL}`, "Yard FL"],
  ]);

  it("names the yard on each side, or none", () => {
    expect(feedLines({ action: "update", payload: { changes: { home_place_id: { from: IL, to: FL } } } }, TRAILER_FIELDS, names)).toEqual(["Changed home yard from Demo Carrier Yard to Yard FL"]);
    expect(changeLines({ home_place_id: { from: null, to: FL } }, TRAILER_FIELDS, names)).toEqual(["Changed home yard from none to Yard FL"]);
  });

  it("the yard ids are place references; a yard the reader cannot read is a plain line", () => {
    expect(refKeys("update", { changes: { home_place_id: { from: IL, to: FL } } }, TRAILER_FIELDS)).toEqual([`place:${IL}`, `place:${FL}`]);
    expect(changeLines({ home_place_id: { from: IL, to: FL } }, TRAILER_FIELDS)).toEqual(["Changed home yard"]);
  });
});
