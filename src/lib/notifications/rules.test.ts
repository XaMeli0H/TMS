import { describe, expect, it } from "vitest";
import { bookedAt, evaluateRoom, type RoomSnapshot, type SnapLoad, type SnapStop } from "./rules";

const NOW = new Date("2026-12-04T15:00:00Z"); // 9:00 AM in Chicago
const min = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();
const HOUR = 60;

const stopOf = (o: Partial<SnapStop> = {}): SnapStop => ({
  id: "s1",
  type: "pickup",
  appointment_start: min(6 * HOUR),
  appointment_end: min(8 * HOUR),
  fcfs: false,
  arrived_at: null,
  tz: "America/Chicago",
  city: "Dallas",
  state: "TX",
  lat: null,
  lng: null,
  ...o,
});

const loadOf = (o: Partial<SnapLoad> = {}): SnapLoad => ({
  id: "L1",
  number: "1042",
  status: "assigned",
  billing_status: "not_ready",
  dispatcher_member_id: "m1",
  driver_id: "d1",
  truck_id: "t1",
  booked_at: min(-30),
  delivered_at: null,
  stops: [stopOf()],
  documents: [],
  position: null,
  etas: {},
  ...o,
});

const room = (o: Partial<RoomSnapshot> = {}): RoomSnapshot => ({ tz: "America/Chicago", loads: [], charges: [], drivers: [], expiring: [], ...o });
const keys = (s: RoomSnapshot, now = NOW) => evaluateRoom(s, now).map((n) => n.dedupeKey).sort();
const doc = (kind: string, review_status: "accepted" | "pending" | "rejected" = "accepted") => ({ kind, review_status, archived_at: null });

describe("appointment soon", () => {
  it("fires when the window opens in 1 h 59 min and not at 2 h 01 min", () => {
    const soon = evaluateRoom(room({ loads: [loadOf({ stops: [stopOf({ appointment_start: min(119) })] })] }), NOW);
    const n = soon.find((x) => x.kind === "appointment_soon");
    expect(n).toMatchObject({
      dedupeKey: "appt:s1",
      audience: "dispatcher",
      module: "loads",
      dispatcherMemberId: "m1",
      loadId: "L1",
      href: "/loads?id=L1",
      title: "Pickup soon",
      body: "Load 1042 · Dallas, TX · 10:59 AM",
    });
    expect(keys(room({ loads: [loadOf({ stops: [stopOf({ appointment_start: min(121) })] })] }))).not.toContain("appt:s1");
  });

  it("is quiet for a stop the truck already reached", () => {
    expect(keys(room({ loads: [loadOf({ stops: [stopOf({ appointment_start: min(60), arrived_at: min(-5) })] })] }))).not.toContain("appt:s1");
  });

  it("reads times in the stop's zone across the fall DST change", () => {
    // 2026-11-01: Chicago goes from CDT to CST at 2:00 AM. 12:30Z is 6:30 AM CST.
    const now = new Date("2026-11-01T12:30:00Z");
    const s = stopOf({ appointment_start: "2026-11-01T14:00:00Z", appointment_end: "2026-11-01T16:00:00Z" });
    const n = evaluateRoom(room({ loads: [loadOf({ booked_at: "2026-10-31T12:00:00Z", documents: [doc("rate_confirmation")], stops: [s] })] }), now);
    expect(n.map((x) => x.body)).toContain("Load 1042 · Dallas, TX · 8:00 AM");
  });
});

describe("late risk", () => {
  it("uses the time rule without a truck position and says so", () => {
    const n = evaluateRoom(room({ loads: [loadOf({ stops: [stopOf({ appointment_start: min(-10), appointment_end: min(HOUR) })] })] }), NOW);
    expect(n.find((x) => x.kind === "late_risk")).toMatchObject({ dedupeKey: "late:s1", title: "Late risk", body: "Load 1042 · Dallas, TX · no truck position" });
  });

  it("checks only the first stop without an arrival", () => {
    const first = stopOf({ id: "s1", appointment_start: min(-60), arrived_at: min(-50) });
    const second = stopOf({ id: "s2", type: "delivery", appointment_start: min(-10), appointment_end: min(HOUR) });
    expect(keys(room({ loads: [loadOf({ status: "en_route_to_receiver", documents: [doc("rate_confirmation")], stops: [first, second] })] }))).toEqual(["late:s2"]);
  });

  it("uses the road ETA the snapshot carries", () => {
    const s = stopOf({ type: "delivery", appointment_start: min(60), appointment_end: min(180), lat: 32.7767, lng: -96.797 });
    const load = loadOf({ status: "en_route_to_receiver", documents: [doc("rate_confirmation")], stops: [s], position: { lat: 33.2, lng: -97.1, recorded_at: min(-5) } });
    const late = (seconds: number) => keys(room({ loads: [{ ...load, etas: { s1: { seconds } } }] })).filter((k) => k.startsWith("late:"));
    expect(late(151 * 60)).toEqual(["late:s1"]);
    expect(late(150 * 60)).toEqual([]);
  });
});

describe("load papers", () => {
  it("rate confirmation missing 1 hour after booking", () => {
    expect(keys(room({ loads: [loadOf({ booked_at: min(-61) })] }))).toContain("ratecon:L1");
    expect(keys(room({ loads: [loadOf({ booked_at: min(-59) })] }))).not.toContain("ratecon:L1");
    expect(keys(room({ loads: [loadOf({ booked_at: min(-61), documents: [doc("rate_confirmation", "pending")] })] }))).not.toContain("ratecon:L1");
    expect(keys(room({ loads: [loadOf({ booked_at: min(-61), documents: [doc("rate_confirmation", "rejected")] })] }))).toContain("ratecon:L1");
    // A revised rate confirmation counts, like it does for the papers.
    expect(keys(room({ loads: [loadOf({ booked_at: min(-61), documents: [doc("revised_rate_confirmation")] })] }))).not.toContain("ratecon:L1");
  });

  it("POD missing 24 hours after delivery, to accounting", () => {
    const delivered = (at: string) => loadOf({ status: "delivered", delivered_at: at, documents: [doc("rate_confirmation"), doc("bol")] });
    const n = evaluateRoom(room({ loads: [delivered(min(-24 * HOUR - 1))] }), NOW).find((x) => x.kind === "pod_missing");
    expect(n).toMatchObject({ dedupeKey: "pod:L1", audience: "module", module: "accounting", title: "POD missing" });
    expect(keys(room({ loads: [delivered(min(-24 * HOUR + 1))] }))).toEqual([]);
  });

  it("all papers in counts a pending document", () => {
    const load = loadOf({ status: "delivered", billing_status: "ready_to_bill", delivered_at: min(-HOUR), documents: [doc("rate_confirmation"), doc("bol", "pending"), doc("pod")] });
    const n = evaluateRoom(room({ loads: [load] }), NOW);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "papers_complete", dedupeKey: "papers:L1", audience: "module", module: "accounting", title: "All papers in" });
    expect(keys(room({ loads: [{ ...load, billing_status: "missing_paperwork" }] }))).toEqual([]);
    expect(keys(room({ loads: [{ ...load, documents: [doc("rate_confirmation"), doc("bol", "rejected"), doc("pod")] }] }))).toEqual([]);
  });
});

describe("cancelled and TONU loads", () => {
  it("give nothing", () => {
    // A TONU load is a cancelled load with a TONU charge; no load rule looks at it.
    const load = loadOf({ status: "cancelled", booked_at: min(-10 * HOUR), stops: [stopOf({ appointment_start: min(30) })] });
    expect(evaluateRoom(room({ loads: [load], drivers: [{ id: "d1", load_id: "L1", next_available_at: min(30), open_loads: 1 }] }), NOW)).toEqual([]);
  });
});

describe("pending charges", () => {
  const load = loadOf({ documents: [doc("rate_confirmation")], stops: [] });
  it("an added charge goes to the dispatcher and to accounting under one key", () => {
    const n = evaluateRoom(room({ loads: [load], charges: [{ id: "c1", load_id: "L1", created_at: min(-5) }] }), NOW);
    expect(n.map((x) => [x.kind, x.dedupeKey, x.audience, x.module])).toEqual([
      ["pending_charge_added", "charge:c1", "dispatcher", "loads"],
      ["pending_charge_added", "charge:c1", "module", "accounting"],
    ]);
  });
  it("still undecided after 24 hours", () => {
    expect(keys(room({ loads: [load], charges: [{ id: "c1", load_id: "L1", created_at: min(-24 * HOUR) }] }))).toEqual(["charge:c1", "charge:c1", "charge_wait:c1", "charge_wait:c1"]);
  });
});

describe("driver available", () => {
  const load = loadOf({ status: "en_route_to_receiver", documents: [doc("rate_confirmation")], stops: [] });
  it("fires 2 hours ahead when nothing is queued", () => {
    const n = evaluateRoom(room({ loads: [load], drivers: [{ id: "d1", load_id: "L1", next_available_at: min(2 * HOUR), open_loads: 1 }] }), NOW);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "driver_available", dedupeKey: "available:d1:L1", audience: "dispatcher", module: "dispatch", dispatcherMemberId: "m1", href: "/drivers?id=d1", body: "Load 1042 ends 11:00 AM" });
  });
  it("is quiet when another load is queued or the end is further out", () => {
    expect(keys(room({ loads: [load], drivers: [{ id: "d1", load_id: "L1", next_available_at: min(HOUR), open_loads: 2 }] }))).toEqual([]);
    expect(keys(room({ loads: [load], drivers: [{ id: "d1", load_id: "L1", next_available_at: min(2 * HOUR + 1), open_loads: 1 }] }))).toEqual([]);
  });
});

describe("file expiring", () => {
  const item = (expires_on: string) => ({ type: "company_file" as const, id: "f1", label: "Insurance certificate", expires_on, module: "accounting" as const, href: "/files?folder=insurance" });
  it("gives a key at 30, 7 and 0 days and none at 31", () => {
    // Today in Chicago is 2026-12-04.
    const at = (d: string) => keys(room({ expiring: [item(d)] }));
    expect([at("2027-01-03"), at("2026-12-11"), at("2026-12-04")]).toEqual([["expiry:company_file:f1:2027-01-03:30"], ["expiry:company_file:f1:2026-12-11:7"], ["expiry:company_file:f1:2026-12-04:0"]]);
    expect(at("2027-01-04")).toEqual([]);
  });
  it("goes to the item's module and never names a person", () => {
    const cdl = { type: "cdl" as const, id: "d1", label: "CDL", expires_on: "2026-12-10", module: "safety" as const, href: "/drivers?id=d1" };
    const [n] = evaluateRoom(room({ expiring: [cdl] }), NOW);
    expect(n).toMatchObject({ kind: "file_expiring", entityType: "driver", module: "safety", audience: "module", title: "CDL expires in 6 days", dedupeKey: "expiry:cdl:d1:2026-12-10:7" });
  });
  it("a renewed date is a new key, so the next expiry pushes again", () => {
    const at = (d: string) => keys(room({ expiring: [item(d)] }));
    expect(at("2026-12-10")).not.toEqual(at("2026-12-09"));
  });
  it("sends a permit to the load's dispatcher", () => {
    const permit = { type: "permit" as const, id: "doc1", label: "Trip permit", expires_on: "2026-12-04", module: "safety" as const, href: "/loads?id=L1", load_id: "L1" };
    const [n] = evaluateRoom(room({ loads: [loadOf({ status: "delivered", delivered_at: min(-HOUR), documents: [doc("rate_confirmation"), doc("bol"), doc("pod")] })], expiring: [permit] }), NOW);
    expect(n).toMatchObject({ entityType: "load_document", audience: "dispatcher", module: "loads", dispatcherMemberId: "m1", loadId: "L1", title: "Trip permit expires today", body: "Load 1042" });
  });
});

describe("bookedAt", () => {
  it("is the first status event that set booked, else the created time", () => {
    const load = { created_at: "2026-12-01T10:00:00Z" };
    const events = [
      { field: "status", to_status: "booked", occurred_at: "2026-12-02T10:00:00Z" },
      { field: "billing_status", to_status: "booked", occurred_at: "2026-12-01T11:00:00Z" },
      { field: "status", to_status: "booked", occurred_at: "2026-12-01T12:00:00Z" },
    ];
    expect(bookedAt(load, events)).toBe("2026-12-01T12:00:00Z");
    expect(bookedAt(load, [])).toBe("2026-12-01T10:00:00Z");
  });
});
