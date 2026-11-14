import type { BillingStatus, LoadEventView, LoadListRow, LoadStatus, LoadStopView } from "@/types/database";
import { billingSwitchedOff, cardOffers, eventZone, isRecordedLate, isStepBack, RECORDED_LATE_MS, stepZone, type CardRights } from "./card";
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
    ["delivered, ready to bill", delivered("ready_to_bill"), "backRefusal:billing_started edit assign", "billing:missing_paperwork/billed/not_ready status", ""],
    ["delivered, billed", delivered("billed"), "backRefusal:billing_started", "billing:paid/ready_to_bill status", ""],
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

  it("with both rights a billed load offers billing only", () => {
    expect(offers(load({ status: "delivered", billing_status: "billed" }, onRoute("delivered")), { edit: true, bill: true })).toBe("backRefusal:billing_started billing:paid/ready_to_bill status");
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
