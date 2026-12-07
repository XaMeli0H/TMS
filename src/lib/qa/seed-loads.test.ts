// The demo loads (scripts/seed-data/loads.ts) are loads the app itself could
// have produced: each passes the dialog's validation, its stamps and history
// come from replaying the status machine, nothing lies in the future or more
// than 60 days back on any day and at any hour the seed runs (daylight-saving
// nights included), crews are the units the drivers really held, and the
// counts the end-to-end checks rely on hold.
import { DEMO_ACCOUNTS } from "../../../scripts/seed-data/foundation";
import { DEMO_LOADS, OTHER_ROOM_LOADS, planRoom, plannedMachine, type PlannedLoad, type SeedFleet, type SeedLoad } from "../../../scripts/seed-data/loads";
import { addDays, assignmentPeriods, hookPeriods, DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { latestStamp, nextStep, stepTimeProblem } from "@/lib/loads/status-machine";
import { validateLoadInput } from "@/lib/loads/validate";
import { timezoneForState } from "@/lib/places/timezone";

const TZ = "America/Chicago";
const DAY = 86_400_000;

/** The fleet of a room as its master data describes it, at `now`. */
function fleetOf(data: SeedMasterData, now: Date): SeedFleet {
  const periods = assignmentPeriods(data.assignments, now);
  const hooks = hookPeriods(data.hooks, now);
  return {
    place: (name) => {
      const p = data.places.find((x) => x.name === name);
      return p ? { lat: Number(p.lat), lng: Number(p.lng), timezone: p.timezone || timezoneForState(p.state)! } : null;
    },
    unitsHeld: (driver, from, to) => {
      const truck =
        periods.find((p) => p.driverNumber === driver && p.assetType === "truck" && p.startedAt <= from && (p.endedAt === null || p.endedAt >= to))?.unitNumber ?? null;
      // The trailer is the one hooked to that truck over the whole period.
      const trailer = truck ? (hooks.find((h) => h.truckUnit === truck && h.startedAt <= from && (h.endedAt === null || h.endedAt >= to))?.trailerUnit ?? null) : null;
      return truck ? { truck, trailer } : null;
    },
  };
}

/** The moments to check: three days (an ordinary one, spring forward, fall back) at four hours each, in the room's zone. */
const MOMENTS: { today: string; now: Date }[] = ["2026-11-14", "2027-03-14", "2026-11-01"].flatMap((today) =>
  ["00:20", "06:30", "12:00", "23:50"].map((hhmm) => ({ today, now: new Date(zonedTimeToUtc(`${today}T${hhmm}`, TZ)!) })),
);

const planDemo = (m: { today: string; now: Date }) => planRoom(DEMO_LOADS, m.today, TZ, m.now, fleetOf(DEMO_MASTER_DATA, m.now));
const planOther = (m: { today: string; now: Date }) => planRoom(OTHER_ROOM_LOADS, m.today, TZ, m.now, fleetOf(OTHER_ROOM_MASTER_DATA, m.now));
const BASE = MOMENTS[2]; // 2026-11-14 12:00 Chicago

const count = <T,>(xs: readonly T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [key(x)]: (a[key(x)] ?? 0) + 1 }), {});
const isActive = (l: SeedLoad) => ACTIVE_STATUSES.includes(l.target);

describe("demo loads: the counts the screens and the end-to-end checks rely on", () => {
  it("has 30 loads in every state", () => {
    expect(DEMO_LOADS.length).toBe(30);
    expect(new Set(DEMO_LOADS.map((l) => l.target))).toEqual(new Set(["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered", "cancelled"]));
    expect(count(DEMO_LOADS, (l) => l.target)).toEqual({ booked: 8, assigned: 1, en_route_to_shipper: 1, at_shipper: 1, loaded: 1, en_route_to_receiver: 2, at_receiver: 1, delivered: 12, cancelled: 3 });
    expect(count(DEMO_LOADS.filter((l) => l.target === "delivered"), (l) => l.billing)).toEqual({ not_ready: 4, missing_paperwork: 2, ready_to_bill: 2, billed: 2, paid: 2 });
    // Needs billing: delivered, billing not yet billed.
    expect(DEMO_LOADS.filter((l) => l.target === "delivered" && l.billing !== "billed" && l.billing !== "paid").length).toBe(8);
    expect(DEMO_LOADS.some((l) => l.stops.length === 5)).toBe(true);
    expect(DEMO_LOADS.filter((l) => l.target === "cancelled").every((l) => (l.cancelNote ?? "").trim() !== "")).toBe(true);
    expect(DEMO_LOADS.filter((l) => l.target !== "cancelled").every((l) => l.cancelNote === undefined)).toBe(true);
  });

  it("has unique references, unique within the other room too", () => {
    for (const loads of [DEMO_LOADS, OTHER_ROOM_LOADS]) expect(new Set(loads.map((l) => l.ref)).size).toBe(loads.length);
  });

  it("books only customers and places a dispatcher could pick", () => {
    for (const [loads, data] of [[DEMO_LOADS, DEMO_MASTER_DATA], [OTHER_ROOM_LOADS, OTHER_ROOM_MASTER_DATA]] as const) {
      for (const l of loads) {
        expect(data.customers.find((c) => c.name === l.customer)?.status, `${l.ref} customer`).toBe("active");
        for (const s of l.stops) {
          const p = data.places.find((x) => x.name === s.place);
          expect(p, `${l.ref} place ${s.place}`).toBeDefined();
          expect(p!.is_banned, `${l.ref} place ${s.place} is banned`).not.toBe("on");
        }
      }
    }
  });

  it("names dispatchers who are members of the room", () => {
    for (const [loads, room] of [[DEMO_LOADS, "demo"], [OTHER_ROOM_LOADS, "other"]] as const) {
      for (const l of loads) if (l.dispatcher) expect(DEMO_ACCOUNTS.find((a) => a.email === l.dispatcher)?.membership?.room, l.ref).toBe(room);
    }
  });

  it("has a realistic rate per mile and money in cents", () => {
    for (const p of planDemo(BASE)) {
      const basis = p.charges.filter((c) => c.kind === "linehaul" || c.kind === "fuel_surcharge").reduce((a, c) => a + c.cents, 0);
      const perMile = basis / 100 / p.loadedMi!;
      expect(perMile, `${p.ref}: $${perMile.toFixed(2)}/mi over ${p.loadedMi} mi`).toBeGreaterThan(1.8);
      expect(perMile, `${p.ref}: $${perMile.toFixed(2)}/mi over ${p.loadedMi} mi`).toBeLessThan(7);
      const linehaul = p.charges.find((c) => c.kind === "linehaul")!.cents;
      expect(linehaul).toBeGreaterThanOrEqual(90_000);
      expect(linehaul).toBeLessThanOrEqual(750_000);
    }
    const kinds = DEMO_LOADS.flatMap((l) => l.charges.map((c) => c.kind));
    expect(kinds.filter((k) => k === "detention")).toHaveLength(1);
    expect(kinds.filter((k) => k === "fuel_surcharge").length).toBeGreaterThan(10);
  });
});

describe.each(MOMENTS)("demo and other room plans on $today at $now", (moment) => {
  const rooms: [string, PlannedLoad[], readonly SeedLoad[]][] = [
    ["demo", planDemo(moment), DEMO_LOADS],
    ["other", planOther(moment), OTHER_ROOM_LOADS],
  ];
  const now = moment.now.getTime();

  it("passes the same validation as the dialog", () => {
    for (const [, plans] of rooms) for (const p of plans) expect(validateLoadInput(p.input), p.ref).toEqual({});
  });

  it("reaches every target by replaying advance, with stamps in order and nothing in the future or older than 60 days", () => {
    for (const [, plans, loads] of rooms) {
      for (const p of plans) {
        const l = loads.find((x) => x.ref === p.ref)!;
        expect(p.status).toBe(l.target);
        expect(p.billing).toBe(l.billing);
        const statusEvents = p.events.filter((e) => e.field === "status");
        expect(statusEvents[0]).toMatchObject({ from: null, to: "booked" });
        // A chain: each event starts where the one before ended.
        for (let i = 1; i < statusEvents.length; i++) expect(statusEvents[i].from, `${p.ref} event ${i}`).toBe(statusEvents[i - 1].to);
        expect(statusEvents.at(-1)!.to).toBe(l.target);
        const billing = p.events.filter((e) => e.field === "billing_status");
        for (let i = 0; i < billing.length; i++) expect(billing[i].from).toBe(i === 0 ? "not_ready" : billing[i - 1].to);
        if (billing.length) expect(billing.at(-1)!.to).toBe(l.billing);
        // Times: in order, at or before now, within 60 days, recorded not before they happened.
        const occurred = p.events.map((e) => Date.parse(e.occurredAt));
        for (let i = 1; i < occurred.length; i++) expect(occurred[i], `${p.ref} order`).toBeGreaterThan(occurred[i - 1]);
        for (const e of p.events) {
          const o = Date.parse(e.occurredAt);
          const r = Date.parse(e.recordedAt);
          expect(o, `${p.ref} ${e.label} in the future`).toBeLessThanOrEqual(now);
          expect(r, `${p.ref} ${e.label} recorded in the future`).toBeLessThanOrEqual(now);
          expect(r).toBeGreaterThanOrEqual(o);
          expect(o, `${p.ref} ${e.label} older than 60 days`).toBeGreaterThanOrEqual(now - 60 * DAY);
        }
        // An event is never recorded after the next one happened (it could not have been entered after it).
        for (let i = 0; i + 1 < p.events.length; i++) expect(Date.parse(p.events[i].recordedAt), `${p.ref} ${p.events[i].label} recorded late`).toBeLessThanOrEqual(occurred[i + 1]);
        expect(Date.parse(p.createdAt)).toBe(occurred[0]);
        expect(p.updatedAt >= p.createdAt).toBe(true);
        // Stamps: the machine's state, none in the future, in route order.
        const m = plannedMachine(p);
        const latest = latestStamp(m);
        if (latest) expect(stepTimeProblem(m, latest, new Date(now).toISOString())).toBeNull();
        const stamps = p.stops.flatMap((s) => [s.arrivedAt, s.departedAt]).filter((x): x is string => x !== null).map(Date.parse);
        expect([...stamps].sort((a, b) => a - b)).toEqual(stamps);
        // Delivered and cancelled agree with their stamps (loads_delivered_at_check, loads_cancelled_at_check).
        expect(p.deliveredAt !== null).toBe(p.status === "delivered");
        expect(p.cancelledAt !== null).toBe(p.status === "cancelled");
        if (p.status === "delivered") expect(p.deliveredAt).toBe(p.stops.at(-1)!.departedAt);
        // From assigned on the machine still knows the next step (an active load is never stuck).
        if (ACTIVE_STATUSES.includes(p.status)) expect(nextStep(m), p.ref).not.toBeNull();
        // Crew rules of the table (loads_crew_required).
        if (p.status !== "booked" && p.status !== "cancelled") expect(p.driver !== null && p.truck !== null).toBe(true);
        if (p.status === "booked") expect([p.driver, p.truck, p.trailer]).toEqual([null, null, null]);
      }
    }
  });

  it("keeps today's arrivals near their windows whatever the hour of the run (windows move with pulled-back steps)", () => {
    for (const [, plans, loads] of rooms) {
      for (const p of plans) {
        const l = loads.find((x) => x.ref === p.ref)!;
        if (!isActive(l)) continue;
        p.stops.forEach((s, i) => {
          if (l.stops[i].day !== 0 || s.arrivedAt === null) return;
          const offMin = (Date.parse(s.arrivedAt) - Date.parse(s.start)) / 60_000;
          // The plan's own spread: up to half an hour early, a quarter hour late (ARRIVAL_OFFSET and its jitter).
          expect(offMin, `${p.ref} stop ${i + 1} arrived ${offMin} min from its window start`).toBeGreaterThanOrEqual(-35);
          expect(offMin, `${p.ref} stop ${i + 1} arrived ${offMin} min from its window start`).toBeLessThanOrEqual(25);
        });
      }
    }
  });

  it("writes no note on a forward step, and every load past assigned has its trip start", () => {
    for (const [, plans] of rooms) {
      for (const p of plans) {
        for (const e of p.events) if (e.note !== null) expect(e.to, `${p.ref} ${e.label}`).toBe("cancelled");
        const started = p.events.some((e) => e.to === "en_route_to_shipper");
        const pastAssigned = p.events.some((e) => e.field === "status" && !["booked", "assigned", "cancelled"].includes(e.to));
        expect(started, p.ref).toBe(pastAssigned);
      }
    }
  });

  it("records most steps when they happened and a few later", () => {
    const late = rooms[0][1].flatMap((p) => p.events.filter((e) => Date.parse(e.recordedAt) - Date.parse(e.occurredAt) > 5 * 60_000));
    expect(late.length).toBe(2);
  });

  it("numbers charges 1..n in the order they are listed", () => {
    for (const [, plans] of rooms) for (const p of plans) expect(p.charges.map((c) => c.sequence)).toEqual(p.charges.map((_, i) => i + 1));
  });

  it("gives a delivered load the trailer its truck pulled then: E1129044, D-112 on 1040 with 27730", () => {
    for (const m of MOMENTS) {
      const p = planDemo(m).find((x) => x.ref === "E1129044")!;
      expect([p.status, p.driver, p.truck, p.trailer], `${m.today} ${m.now.toISOString()}`).toEqual(["delivered", "D-112", "1040", "27730"]);
    }
  });

  it("gives each active driver one active load and their own truck and trailer; nobody terminated on the road", () => {
    const plans = rooms[0][1];
    const active = plans.filter((p) => ACTIVE_STATUSES.includes(p.status));
    expect(active.map((p) => p.driver).sort()).toEqual(["D-101", "D-102", "D-103", "D-104", "D-105", "D-106", "D-107"]);
    for (const p of active) {
      const n = Number(p.driver!.slice(2)) - 101;
      expect([p.truck, p.trailer], p.ref).toEqual([String(1031 + n), String(27721 + n)]);
      const d = DEMO_MASTER_DATA.drivers.find((x) => x.fields.driver_number === p.driver)!;
      expect(d.fields.status).toBe("active");
    }
  });

  it("leaves D-108 and D-109 without active loads", () => {
    expect(DEMO_LOADS.filter((l) => isActive(l) && (l.driver === "D-108" || l.driver === "D-109"))).toEqual([]);
  });

  it("keeps the five-stop load away from D-101 and D-102", () => {
    const five = DEMO_LOADS.find((l) => l.stops.length === 5)!;
    expect(five.target).toBe("en_route_to_receiver");
    expect(["D-103", "D-104", "D-105", "D-106", "D-107"]).toContain(five.driver);
    // Past the second pickup, on the way to the first delivery.
    const p = rooms[0][1].find((x) => x.ref === five.ref)!;
    expect(p.stops.map((s) => s.type)).toEqual(["pickup", "pickup", "delivery", "delivery", "delivery"]);
    expect(p.stops.map((s) => [s.arrivedAt !== null, s.departedAt !== null])).toEqual([[true, true], [true, true], [false, false], [false, false], [false, false]]);
  });

  it("hauls with nobody twice at once, and with nobody after they left", () => {
    for (const [room, plans] of rooms) {
      const trips = plans
        .filter((p) => p.driver !== null && p.events.length > 1)
        .map((p) => {
          // On the road from the trip's start (a driver may be given the next load while finishing one).
          const from = Date.parse((p.events.find((e) => e.to === "en_route_to_shipper") ?? p.events[1]).occurredAt);
          const last = p.events.filter((e) => e.field === "status").at(-1)!;
          const to = ACTIVE_STATUSES.includes(p.status) ? now : Date.parse(last.occurredAt);
          return { ref: p.ref, driver: p.driver!, truck: p.truck!, from, to };
        });
      for (const a of trips) {
        for (const b of trips) {
          if (a === b || (a.driver !== b.driver && a.truck !== b.truck)) continue;
          expect(a.to < b.from || b.to < a.from, `${room}: ${a.ref} and ${b.ref} overlap`).toBe(true);
        }
      }
      const data = room === "demo" ? DEMO_MASTER_DATA : OTHER_ROOM_MASTER_DATA;
      for (const t of trips) {
        const off = data.drivers.find((d) => d.fields.driver_number === t.driver)!.fields.terminated_on;
        if (off !== undefined) expect(t.to, `${t.ref} after ${t.driver} left`).toBeLessThan(Date.parse(zonedTimeToUtc(`${addDays(moment.today, off)}T00:00`, TZ)!));
      }
    }
  });

  it("books the other room's first load on the demo room's first booking day (equal first numbers)", () => {
    const [demo, other] = [rooms[0][1], rooms[1][1]];
    expect(other).toHaveLength(3);
    expect(new Set(other.map((p) => p.status))).toEqual(new Set(["booked", "en_route_to_receiver", "delivered"]));
    expect(todayIn(TZ, new Date(other[0].createdAt)).slice(0, 7)).toBe(todayIn(TZ, new Date(demo[0].createdAt)).slice(0, 7));
    expect(other.every((p) => p.driver === null || p.driver === "D-101")).toBe(true);
  });
});
