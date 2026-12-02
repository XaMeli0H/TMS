import type { BillingStatus, LoadEventView, LoadListRow, LoadStatus, LoadStopView } from "@/types/database";
import { errorMessage } from "@/lib/errors/messages";
import { formatDayTime } from "@/lib/format/datetime";
import {
  backCrewHint, backRefusalMessage, billingNote, billingSwitchedOff, cardOffers, eventZone, isRecordedLate, isStepBack, RECORDED_LATE_MS, stepTimeMessage, stepZone, type CardRights,
} from "./card";
import { advance, nextStep } from "./status-machine";
import type { LoadDetail } from "./types";

const ROOM = "America/Chicago";
const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"];

function stops(types: ("pickup" | "delivery")[] = ["pickup", "pickup", "delivery", "delivery"]): LoadStopView[] {
  return types.map((stop_type, i) => ({ id: `s${i + 1}`, sequence: i + 1, stop_type, arrived_at: null, departed_at: null, place_timezone: ZONES[i % ZONES.length] }) as unknown as LoadStopView);
}

function load(patch: Partial<LoadListRow> = {}, st: LoadStopView[] = stops()): LoadDetail {
  const row = {
    id: "l1",
    status: "booked",
    billing_status: "not_ready",
    driver_id: "d1",
    truck_id: "t1",
    trailer_id: null,
    delivered_at: null,
    driver_status: "active",
    driver_archived_at: null,
    truck_archived_at: null,
    trailer_archived_at: null,
    current_stop_tz: null,
    ...patch,
  } as LoadListRow;
  return { load: row, stops: st, charges: [], events: [] };
}

const at = (i: number, t: string) => `2026-11-1${i}T${t}:00.000Z`;
/** Stops stamped for a status on the two-pickup, two-delivery route (the machine's own states). */
function onRoute(status: LoadStatus): LoadStopView[] {
  const s = stops();
  const arrive = (i: number) => (s[i] = { ...s[i], arrived_at: at(1, `1${i}:00`) });
  const depart = (i: number) => (s[i] = { ...s[i], departed_at: at(1, `1${i}:30`) });
  if (status === "at_shipper" || status === "loaded") arrive(0);
  const through = (n: number) => {
    for (let i = 0; i < n; i++) {
      arrive(i);
      depart(i);
    }
  };
  if (status === "en_route_to_receiver") through(2);
  if (status === "at_receiver") {
    through(2);
    arrive(2);
  }
  if (status === "delivered") through(4);
  return s;
}

const EDIT: CardRights = { edit: true, bill: false };
const BILL: CardRights = { edit: false, bill: true };
const VIEW: CardRights = { edit: false, bill: false };

/** The offers as a compact string, for the matrix. */
function offers(d: LoadDetail, can: CardRights): string {
  const o = cardOffers(d, can);
  const parts = [
    o.next ? `next:${o.next.label}` : null,
    o.nextBlocked ? `blocked:${o.nextBlocked}` : null,
    o.assignCrew ? "assignCrew" : null,
    o.routeBroken ? "routeBroken" : null,
    o.back ? `back:${o.back}` : null,
    o.backRefusal ? `backRefusal:${o.backRefusal}` : null,
    o.billing.length ? `billing:${o.billing.join("/")}` : null,
    o.status ? "status" : null,
    o.cancel ? "cancel" : null,
    o.edit ? "edit" : null,
    o.assign ? "assign" : null,
  ];
  return parts.filter(Boolean).join(" ");
}

describe("cardOffers: rights × state", () => {
  const delivered = (b: BillingStatus) => load({ status: "delivered", billing_status: b }, onRoute("delivered"));
  const cases: [string, LoadDetail, string, string, string][] = [
    // [state, load, loads edit, loads view + accounting edit, view only]
    ["booked without a truck", load({ truck_id: null }), "assignCrew status cancel edit assign", "", ""],
    ["booked without a driver", load({ driver_id: null }), "assignCrew status cancel edit assign", "", ""],
    ["booked without driver and truck (a fresh load)", load({ driver_id: null, truck_id: null }), "assignCrew status cancel edit assign", "", ""],
    ["booked with its crew", load(), "next:Mark assigned status cancel edit assign", "", ""],
    ["assigned", load({ status: "assigned" }), "next:Start trip back:booked status cancel edit assign", "", ""],
    ["en route to shipper", load({ status: "en_route_to_shipper" }), "next:Arrived at shipper back:assigned status cancel edit assign", "", ""],
    ["at shipper", load({ status: "at_shipper" }, onRoute("at_shipper")), "next:Loaded back:en_route_to_shipper status cancel edit assign", "", ""],
    ["at receiver", load({ status: "at_receiver" }, onRoute("at_receiver")), "next:Departed receiver back:en_route_to_receiver status cancel edit assign", "", ""],
    ["delivered, not ready", delivered("not_ready"), "back:at_receiver status edit assign", "billing:missing_paperwork/ready_to_bill status", ""],
    ["delivered, missing paperwork", delivered("missing_paperwork"), "backRefusal:billing_started edit assign", "billing:ready_to_bill/not_ready status", ""],
    ["delivered, ready to bill", delivered("ready_to_bill"), "backRefusal:billing_started edit assign", "billing:missing_paperwork/not_ready status", ""],
    // Phase 5: billed and paid are the invoice's; nothing is moved by hand (the card's Billing block voids or pays).
    ["delivered, billed", delivered("billed"), "backRefusal:billing_started", "", ""],
    ["delivered, paid", delivered("paid"), "backRefusal:billing_started", "", ""],
    ["cancelled", load({ status: "cancelled" }), "", "", ""],
    ["terminated driver, assigned", load({ status: "assigned", driver_status: "terminated" }), "next:Start trip blocked:driver_inactive back:booked status cancel edit assign", "", ""],
    ["archived trailer, en route", load({ status: "en_route_to_shipper", trailer_archived_at: "2026-11-10T00:00:00Z" }), "next:Arrived at shipper blocked:asset_archived back:assigned status cancel edit assign", "", ""],
    ["malformed route, booked with crew", load({}, stops(["delivery", "pickup"])), "routeBroken cancel edit assign", "routeBroken", "routeBroken"],
    ["malformed route, booked without crew", load({ driver_id: null }, stops(["delivery", "pickup"])), "routeBroken cancel edit assign", "routeBroken", "routeBroken"],
  ];
  it.each(cases)("%s", (_name, d, edit, bill, view) => {
    expect(offers(d, EDIT)).toBe(edit);
    expect(offers(d, BILL)).toBe(bill);
    expect(offers(d, VIEW)).toBe(view);
  });

  it("with both rights a billed load offers no billing move by hand (Phase 5: only its invoice moves it)", () => {
    expect(offers(load({ status: "delivered", billing_status: "billed" }, onRoute("delivered")), { edit: true, bill: true })).toBe("backRefusal:billing_started");
  });
});

describe("stepZone: the zone a step is entered in, walked over a two-pickup, two-delivery load", () => {
  it("is the first stop's for Mark assigned and Start trip, then the stop each step acts on", () => {
    let d = load();
    const seen: string[] = [];
    let now = Date.parse("2026-11-12T00:00:00Z");
    for (;;) {
      const step = nextStep({ ...d.load, stops: d.stops });
      if (!step) break;
      seen.push(`${step.label}@${stepZone(d, step, ROOM)}`);
      now += 3_600_000;
      const r = advance({ ...d.load, stops: d.stops }, new Date(now).toISOString(), new Date(now).toISOString());
      if (!r.ok) throw new Error(r.code);
      d = { ...d, load: { ...d.load, status: r.load.status }, stops: d.stops.map((s, i) => ({ ...s, ...r.load.stops[i] })) };
    }
    expect(seen).toEqual([
      "Mark assigned@America/New_York",
      "Start trip@America/New_York",
      "Arrived at shipper@America/New_York",
      "Loaded@America/New_York",
      "Departed shipper@America/New_York",
      "Arrived at shipper@America/Chicago",
      "Loaded@America/Chicago",
      "Departed shipper@America/Chicago",
      "Arrived at receiver@America/Denver",
      "Departed receiver@America/Denver",
      "Arrived at receiver@America/Los_Angeles",
      "Mark delivered@America/Los_Angeles",
    ]);
  });

  it("shows each history event in the zone it was entered in", () => {
    const st = stops();
    const ev = (from: string | null, to: string, stop_id: string | null, note: string | null = null, field = "status") => ({ field, from_status: from, to_status: to, stop_id, note }) as LoadEventView;
    expect(eventZone(st, ev("booked", "assigned", null), ROOM)).toBe("America/New_York");
    expect(eventZone(st, ev(null, "assigned", null), ROOM)).toBe("America/New_York");
    expect(eventZone(st, ev("assigned", "en_route_to_shipper", null), ROOM)).toBe("America/New_York");
    expect(eventZone(st, ev("loaded", "en_route_to_shipper", "s2"), ROOM)).toBe("America/Chicago");
    expect(eventZone(st, ev(null, "booked", null), ROOM)).toBe(ROOM);
    expect(eventZone(st, ev("en_route_to_shipper", "assigned", null, "Wrong"), ROOM)).toBe(ROOM);
    expect(eventZone(st, ev("en_route_to_shipper", "cancelled", null, "Gone"), ROOM)).toBe(ROOM);
    expect(eventZone(st, ev("not_ready", "ready_to_bill", null, null, "billing_status"), ROOM)).toBe(ROOM);
    expect(eventZone([], ev("booked", "assigned", null), ROOM)).toBe(ROOM);
  });
});

describe("isStepBack and isRecordedLate at their boundaries", () => {
  it("a step back is a status event with a note that is not a cancel", () => {
    expect(isStepBack({ field: "status", to_status: "at_shipper", note: "x" })).toBe(true);
    expect(isStepBack({ field: "status", to_status: "en_route_to_shipper", note: null })).toBe(false);
    expect(isStepBack({ field: "status", to_status: "cancelled", note: "x" })).toBe(false);
    expect(isStepBack({ field: "billing_status", to_status: "not_ready", note: "x" })).toBe(false);
  });

  it("recorded late means more than 5 minutes after", () => {
    const t = "2026-11-11T18:42:00.000Z";
    const plus = (ms: number) => new Date(Date.parse(t) + ms).toISOString();
    expect(isRecordedLate(t, plus(RECORDED_LATE_MS))).toBe(false);
    expect(isRecordedLate(t, plus(RECORDED_LATE_MS + 1))).toBe(true);
    expect(isRecordedLate(t, plus(-60_000))).toBe(false);
  });
});

// ── Fix wave W2, item 5: billing switched off for the room ──
describe("billingSwitchedOff", () => {
  const room = (mods: string[]) => ({ enabled_modules: mods });
  const member = (access: Record<string, string>, owner = false) => ({ is_owner: owner, is_active: true, module_access: access });

  it("a member who would bill (accounting edit, owner, admin edit) in a room with Accounting off", () => {
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads"]), member: member({ loads: "view", accounting: "edit" }) })).toBe(true);
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads"]), member: member({}, true) })).toBe(true);
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads"]), member: member({ admin: "edit" }) })).toBe(true);
    expect(billingSwitchedOff({ isPlatformAdmin: true, organization: room(["loads"]), member: null })).toBe(true);
  });

  it("not when Accounting is on, nor for someone who would not bill anyway", () => {
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads", "accounting"]), member: member({ accounting: "edit" }) })).toBe(false);
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads"]), member: member({ loads: "edit", accounting: "view" }) })).toBe(false);
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: room(["loads"]), member: { ...member({ accounting: "edit" }), is_active: false } })).toBe(false);
    expect(billingSwitchedOff({ isPlatformAdmin: false, organization: null, member: null })).toBe(false);
  });
});

describe("cardOffers: a delivered load whose crew can no longer haul it (fix round 2, ruling 1)", () => {
  const delivered = (patch: Partial<LoadListRow>) => load({ status: "delivered", delivered_at: at(2, "10:00"), ...patch }, onRoute("delivered"));

  it("offers no step back that will be refused, and says why (the crew's code)", () => {
    expect(offers(delivered({ truck_archived_at: at(3, "09:00") }), EDIT)).toBe("backRefusal:asset_archived edit assign");
    expect(offers(delivered({ trailer_id: "r1", trailer_archived_at: at(3, "09:00") }), EDIT)).toBe("backRefusal:asset_archived edit assign");
    expect(offers(delivered({ driver_status: "terminated" }), EDIT)).toBe("backRefusal:driver_inactive edit assign");
    expect(offers(delivered({}), EDIT)).toBe("back:at_receiver status edit assign");
  });

  it("billing first: a billed load says billing, not the crew", () => {
    expect(cardOffers(delivered({ billing_status: "billed", truck_archived_at: at(3, "09:00") }), EDIT).backRefusal).toBe("billing_started");
  });
});

// ── Exploratory fix wave, stream A1 ──
describe("the crew hint names both ways out of a refused step back (review 3, Minor 2 and 3)", () => {
  it("restore or change", () => {
    expect(backCrewHint("asset_archived")).toBe("Restore the archived truck or trailer, or change the crew, before stepping back.");
    expect(backCrewHint("driver_inactive")).toBe("Make the driver active again, or change the driver, before stepping back.");
    expect(backCrewHint("billing_started")).toBeNull();
  });
  it("a refusal from the database in a race reads the same two sentences as the card", () => {
    expect(errorMessage("back_asset_archived")).toBe(`${errorMessage("asset_archived")} ${backCrewHint("asset_archived")}`);
    expect(errorMessage("back_driver_inactive")).toBe(`${errorMessage("driver_inactive")} ${backCrewHint("driver_inactive")}`);
  });
});

describe("stepTimeMessage: the time refusal names its limit in the field's zone (A1-1)", () => {
  it("with the limit: the card's day-time format in the given zone", () => {
    const limit = "2026-11-14T21:32:10.250Z";
    expect(stepTimeMessage("time_before_previous", limit, "America/Chicago")).toBe(`This time is earlier than the previous step (${formatDayTime(limit, "America/Chicago")}).`);
    expect(stepTimeMessage("time_before_previous", limit, "America/Chicago")).toMatch(/^This time is earlier than the previous step \(Sat 11\/14(\/26)? 3:32 PM\)\.$/);
  });
  it("without the limit, or for another code: the plain sentence", () => {
    expect(stepTimeMessage("time_before_previous", null, "America/Chicago")).toBe("This time is earlier than the previous step on this load.");
    expect(stepTimeMessage("time_before_previous", "garbage", "America/Chicago")).toBe("This time is earlier than the previous step on this load.");
    expect(stepTimeMessage("time_in_future", "2026-11-14T21:32:10.250Z", "America/Chicago")).toBe("This time is in the future.");
    expect(stepTimeMessage(undefined, null, "America/Chicago")).toBeUndefined();
  });
});

describe("billing wording (A1-2)", () => {
  it("billing has started: who can reset reads how; everyone else the current sentence; Accounting off: one sentence", () => {
    expect(backRefusalMessage("billing_started", { canResetBilling: true, accountingOff: false })).toBe("Billing has started for this load. Reset billing to change it.");
    expect(backRefusalMessage("billing_started", { canResetBilling: false, accountingOff: false })).toBe("Billing has started for this load. Ask accounting to reset it first.");
    expect(backRefusalMessage("billing_started", { canResetBilling: false, accountingOff: true })).toBe("Billing is switched off for this company. Turn Accounting back on to change this load.");
    expect(backRefusalMessage("asset_archived", { canResetBilling: true, accountingOff: false })).toBe(`${errorMessage("asset_archived")} ${backCrewHint("asset_archived")}`);
  });

  const row = (status: LoadStatus, billing_status: BillingStatus) => ({ status, billing_status });
  const can = (patch: Partial<CardRights & { billingOff: boolean; accountingOff: boolean }> = {}) => ({ edit: true, bill: false, billingOff: false, accountingOff: false, ...patch });
  it("Accounting off: once billing has started, one sentence for everyone; before, the would-be biller's line", () => {
    for (const b of ["missing_paperwork", "ready_to_bill", "billed", "paid"] as const) {
      for (const c of [can({ accountingOff: true }), can({ accountingOff: true, billingOff: true })]) {
        expect(billingNote(row("delivered", b), c), b).toBe("Billing is switched off for this company. Turn Accounting back on to change this load.");
      }
    }
    expect(billingNote(row("delivered", "not_ready"), can({ accountingOff: true, billingOff: true }))).toBe("Billing is switched off for this company.");
    expect(billingNote(row("delivered", "not_ready"), can({ accountingOff: true }))).toBeNull();
  });
  it("Accounting on: the lock lines; a delivered load for someone who cannot bill says accounting takes it from here", () => {
    expect(billingNote(row("delivered", "billed"), can())).toBe("Billed: charges, stops and crew are locked until accounting voids the invoice.");
    expect(billingNote(row("delivered", "paid"), can({ bill: true }))).toBe("Paid: charges, stops and crew are locked.");
    for (const b of ["not_ready", "missing_paperwork", "ready_to_bill"] as const) {
      expect(billingNote(row("delivered", b), can()), b).toBe("Delivered. Accounting handles billing from here.");
      expect(billingNote(row("delivered", b), can({ bill: true })), b).toBeNull();
    }
    expect(billingNote(row("at_receiver", "not_ready"), can())).toBeNull();
  });
});

describe("A1 fix round 1, ruling 5: the billed lock line follows who can reset", () => {
  const can = (bill: boolean) => ({ edit: true, bill, billingOff: false, accountingOff: false });
  it("someone who can reset billing reads how; everyone else that accounting resets it", () => {
    expect(billingNote({ status: "delivered", billing_status: "billed" }, can(true))).toBe("Billed: charges, stops and crew are locked. Void the invoice to change them.");
    expect(billingNote({ status: "delivered", billing_status: "billed" }, can(false))).toBe("Billed: charges, stops and crew are locked until accounting voids the invoice.");
    // Paid cannot be reset by anyone: one line for all.
    for (const bill of [true, false]) expect(billingNote({ status: "delivered", billing_status: "paid" }, can(bill))).toBe("Paid: charges, stops and crew are locked.");
  });
});

describe("cardOffers: Duplicate (group 3, point 3)", () => {
  it("is offered with loads edit on any load, the closed and imported ones too", () => {
    for (const d of [load(), load({ status: "cancelled" }), load({ status: "delivered", billing_status: "paid" }), load({ imported_at: "2026-10-01T00:00:00Z" })]) {
      expect(cardOffers(d, EDIT).duplicate).toBe(true);
      expect(cardOffers(d, BILL).duplicate).toBe(false);
      expect(cardOffers(d, VIEW).duplicate).toBe(false);
    }
  });
});
