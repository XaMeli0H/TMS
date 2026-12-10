// Notification rules (spec B "Rules and who gets them"). Pure: the sweep and
// notifyNow fill a RoomSnapshot from the database and store what comes out.
// Every key names the thing, not the moment (spec "Calls" 1), so a condition
// found again is the same row and never a second push.
import { papersMissing } from "@/lib/accounting/papers";
import { daysBetween } from "@/lib/accounting/dates";
import { formatDate, formatTime, todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { stopDeadline } from "@/lib/loads/fcfs";
import type { BillingStatus, LoadDocumentReviewStatus, LoadStatus } from "@/types/database";
import { LATE_WINDOW_H, lateRisk, type TruckPosition } from "./eta";
import type { NotificationKind, NotificationModule } from "./kinds";

/** Appointment soon: the window opens in this many hours or less. */
export const APPOINTMENT_SOON_H = 2;
/** Rate confirmation missing this many hours after booking. */
export const RATE_CON_AFTER_H = 1;
/** POD missing this many hours after delivery. */
export const POD_AFTER_H = 24;
/** A pending charge still undecided after this many hours. */
export const CHARGE_WAITING_H = 24;
/** Driver available: the current load ends in this many hours or less. */
export const DRIVER_AVAILABLE_H = 2;
/** File expiring: a notice when this many days or fewer are left, again at each smaller step. */
export const EXPIRY_STEPS = [30, 7, 0] as const;

const HOUR = 3_600_000;

export type SnapStop = {
  id: string;
  type: "pickup" | "delivery";
  appointment_start: string | null;
  appointment_end: string | null;
  fcfs: boolean;
  arrived_at: string | null;
  /** The place's time zone. */
  tz: string;
  city: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
};

export type SnapDoc = { kind: string; review_status: LoadDocumentReviewStatus; archived_at: string | null };

export type SnapLoad = {
  id: string;
  number: string;
  status: LoadStatus;
  billing_status: BillingStatus;
  dispatcher_member_id: string | null;
  /** The crew, for the home screen's "pickup without a driver or truck" (the notices do not read it). */
  driver_id: string | null;
  truck_id: string | null;
  /** See `bookedAt`. */
  booked_at: string;
  delivered_at: string | null;
  /** In route order. */
  stops: SnapStop[];
  documents: SnapDoc[];
  /** The assigned truck's last position. */
  position: TruckPosition | null;
  /** Apple's road time from the position, by stop id, when the sweep asked. */
  etas: Record<string, { seconds: number } | null>;
};

/** A pending charge still undecided. */
export type SnapCharge = { id: string; load_id: string; created_at: string };

/** A driver on an open load: when it ends and how many open loads they have. */
export type SnapDriver = { id: string; load_id: string; next_available_at: string | null; open_loads: number };

export type ExpiryType = "company_file" | "compliance_item" | "cdl" | "medical_card" | "permit";

export type SnapExpiry = {
  type: ExpiryType;
  id: string;
  /** What expires, never a person's name: "Insurance certificate", "CDL", "Trip permit". */
  label: string;
  expires_on: string;
  /** The module that sees it: the folder's for company files, safety for the rest. */
  module: "safety" | "accounting";
  href: string;
  /** A permit's load: the notice goes to that load's dispatcher. */
  load_id?: string | null;
};

export type RoomSnapshot = { tz: string; loads: SnapLoad[]; charges: SnapCharge[]; drivers: SnapDriver[]; expiring: SnapExpiry[] };

export type NoticeEntity = "load" | "company_file" | "compliance_item" | "driver" | "load_document";

/** One row per member who may see it; the store expands the audience to members. */
export type Notice = {
  kind: NotificationKind;
  module: NotificationModule;
  /** "dispatcher": the load's dispatcher, every `dispatch` edit member when it has none; "module": members with the module at view. */
  audience: "dispatcher" | "module";
  dispatcherMemberId: string | null;
  entityType: NoticeEntity;
  entityId: string;
  loadId: string | null;
  title: string;
  body: string;
  href: string;
  dedupeKey: string;
  dueAt: string;
};

const iso = (ms: number) => new Date(ms).toISOString();
const placeOf = (s: SnapStop) => [s.city, s.state].filter(Boolean).join(", ");
const line = (...parts: (string | null | undefined)[]) => parts.filter((p) => p !== null && p !== undefined && p !== "").join(" · ");
const loadHref = (id: string) => `/loads?id=${id}`;

/** Present for papers: not archived and not rejected (a pending document counts, like the Papers complete tab). */
const hasDoc = (docs: readonly SnapDoc[], kind: string) => docs.some((d) => d.kind === kind && d.archived_at === null && d.review_status !== "rejected");

/** Not cancelled (TONU is a cancelled load) and not delivered. */
const isOpen = (l: SnapLoad) => l.status !== "cancelled" && l.status !== "delivered";

function forDispatcher(l: SnapLoad, n: Omit<Notice, "audience" | "dispatcherMemberId" | "loadId" | "module"> & { module?: NotificationModule }): Notice {
  return { ...n, module: n.module ?? "loads", audience: "dispatcher", dispatcherMemberId: l.dispatcher_member_id, loadId: l.id };
}

function forModule(module: NotificationModule, loadId: string | null, n: Omit<Notice, "audience" | "dispatcherMemberId" | "loadId" | "module">): Notice {
  return { ...n, module, audience: "module", dispatcherMemberId: null, loadId };
}

function stopNotices(l: SnapLoad, now: Date): Notice[] {
  const out: Notice[] = [];
  const t = now.getTime();
  for (const s of l.stops) {
    if (s.arrived_at !== null || s.appointment_start === null) continue;
    const opens = Date.parse(s.appointment_start);
    if (opens > t && opens - t <= APPOINTMENT_SOON_H * HOUR) {
      out.push(
        forDispatcher(l, {
          kind: "appointment_soon",
          entityType: "load",
          entityId: l.id,
          title: s.type === "pickup" ? "Pickup soon" : "Delivery soon",
          body: line(`Load ${l.number}`, placeOf(s), formatTime(s.appointment_start, s.tz)),
          href: loadHref(l.id),
          dedupeKey: `appt:${s.id}`,
          dueAt: s.appointment_start,
        }),
      );
    }
  }
  // Late risk looks at the stop the truck is heading to: the first one without an arrival.
  const next = l.stops.find((s) => s.arrived_at === null);
  if (next !== undefined && next.appointment_start !== null) {
    const deadline = stopDeadline(next.appointment_start, next.appointment_end, next.tz, next.fcfs);
    if (Date.parse(deadline) - t <= LATE_WINDOW_H * HOUR) {
      const r = lateRisk(
        { ...next, appointment_start: next.appointment_start, notDispatched: l.status === "booked" || l.status === "assigned" },
        l.position,
        l.etas[next.id] ?? null,
        now,
      );
      if (r.late) {
        out.push(
          forDispatcher(l, {
            kind: "late_risk",
            entityType: "load",
            entityId: l.id,
            title: "Late risk",
            body: line(`Load ${l.number}`, placeOf(next), r.text),
            href: loadHref(l.id),
            dedupeKey: `late:${next.id}`,
            dueAt: deadline,
          }),
        );
      }
    }
  }
  return out;
}

function paperNotices(l: SnapLoad, now: Date): Notice[] {
  const out: Notice[] = [];
  const t = now.getTime();
  if (isOpen(l)) {
    const due = Date.parse(l.booked_at) + RATE_CON_AFTER_H * HOUR;
    if (t >= due && !hasDoc(l.documents, "rate_confirmation") && !hasDoc(l.documents, "revised_rate_confirmation")) {
      out.push(
        forDispatcher(l, {
          kind: "rate_con_missing",
          entityType: "load",
          entityId: l.id,
          title: "Rate confirmation missing",
          body: `Load ${l.number}`,
          href: loadHref(l.id),
          dedupeKey: `ratecon:${l.id}`,
          dueAt: iso(due),
        }),
      );
    }
  }
  if (l.status === "delivered") {
    const deliveredAt = l.delivered_at ?? l.booked_at;
    const podDue = Date.parse(deliveredAt) + POD_AFTER_H * HOUR;
    if (l.delivered_at !== null && t >= podDue && !hasDoc(l.documents, "pod")) {
      out.push(
        forModule("accounting", l.id, {
          kind: "pod_missing",
          entityType: "load",
          entityId: l.id,
          title: "POD missing",
          body: `Load ${l.number}`,
          href: loadHref(l.id),
          dedupeKey: `pod:${l.id}`,
          dueAt: iso(podDue),
        }),
      );
    }
    if (l.billing_status === "ready_to_bill" && papersMissing(l.documents).length === 0) {
      out.push(
        forModule("accounting", l.id, {
          kind: "papers_complete",
          entityType: "load",
          entityId: l.id,
          title: "All papers in",
          body: `Load ${l.number} is ready to bill`,
          href: loadHref(l.id),
          dedupeKey: `papers:${l.id}`,
          dueAt: deliveredAt,
        }),
      );
    }
  }
  return out;
}

function chargeNotices(c: SnapCharge, l: SnapLoad, now: Date): Notice[] {
  const both = (kind: NotificationKind, title: string, key: string, dueAt: string): Notice[] => {
    const n = { kind, entityType: "load" as const, entityId: l.id, title, body: `Load ${l.number}`, href: loadHref(l.id), dedupeKey: key, dueAt };
    return [forDispatcher(l, n), forModule("accounting", l.id, n)];
  };
  const out = both("pending_charge_added", "Pending charge added", `charge:${c.id}`, c.created_at);
  const waitDue = Date.parse(c.created_at) + CHARGE_WAITING_H * HOUR;
  if (now.getTime() >= waitDue) out.push(...both("pending_charge_waiting", "Pending charge waiting", `charge_wait:${c.id}`, iso(waitDue)));
  return out;
}

function driverNotice(d: SnapDriver, l: SnapLoad, roomTz: string, now: Date): Notice | null {
  if (d.open_loads !== 1 || d.next_available_at === null) return null;
  const ends = Date.parse(d.next_available_at);
  if (!Number.isFinite(ends) || ends - now.getTime() > DRIVER_AVAILABLE_H * HOUR) return null;
  const tz = l.stops.at(-1)?.tz ?? roomTz;
  return forDispatcher(l, {
    module: "dispatch",
    kind: "driver_available",
    entityType: "driver",
    entityId: d.id,
    title: "Driver available soon",
    body: `Load ${l.number} ends ${formatTime(d.next_available_at, tz)}`,
    href: `/drivers?id=${d.id}`,
    dedupeKey: `available:${d.id}:${l.id}`,
    dueAt: d.next_available_at,
  });
}

const EXPIRY_ENTITY: Record<ExpiryType, NoticeEntity> = {
  company_file: "company_file",
  compliance_item: "compliance_item",
  cdl: "driver",
  medical_card: "driver",
  permit: "load_document",
};

function expiryTitle(label: string, days: number): string {
  if (days < 0) return `${label} expired`;
  if (days === 0) return `${label} expires today`;
  return `${label} expires in ${days} ${days === 1 ? "day" : "days"}`;
}

function expiryNotice(e: SnapExpiry, loads: ReadonlyMap<string, SnapLoad>, today: string, roomTz: string): Notice | null {
  const days = daysBetween(today, e.expires_on);
  const step = [...EXPIRY_STEPS].reverse().find((s) => days <= s);
  if (step === undefined) return null;
  const n = {
    kind: "file_expiring" as const,
    entityType: EXPIRY_ENTITY[e.type],
    entityId: e.id,
    title: expiryTitle(e.label, days),
    body: `Expires ${formatDate(e.expires_on)}`,
    href: e.href,
    // The date is in the key: a renewed paper is a new condition and pushes again at each step.
    dedupeKey: `expiry:${e.type}:${e.id}:${e.expires_on}:${step}`,
    dueAt: zonedTimeToUtc(`${e.expires_on}T00:00`, roomTz) ?? `${e.expires_on}T00:00:00Z`,
  };
  if (e.type === "permit" && e.load_id) {
    const l = loads.get(e.load_id);
    if (l === undefined) return null;
    return forDispatcher(l, { ...n, body: `Load ${l.number}` });
  }
  return forModule(e.module, null, n);
}

/** Every notice the room's state calls for at `now`. */
export function evaluateRoom(snapshot: RoomSnapshot, now: Date): Notice[] {
  const loads = new Map(snapshot.loads.map((l) => [l.id, l]));
  const out: Notice[] = [];
  for (const l of snapshot.loads) {
    if (isOpen(l)) out.push(...stopNotices(l, now));
    out.push(...paperNotices(l, now));
  }
  for (const c of snapshot.charges) {
    const l = loads.get(c.load_id);
    if (l !== undefined && l.status !== "cancelled") out.push(...chargeNotices(c, l, now));
  }
  for (const d of snapshot.drivers) {
    const l = loads.get(d.load_id);
    const n = l !== undefined && isOpen(l) ? driverNotice(d, l, snapshot.tz, now) : null;
    if (n !== null) out.push(n);
  }
  const today = todayIn(snapshot.tz, now);
  for (const e of snapshot.expiring) {
    const n = expiryNotice(e, loads, today, snapshot.tz);
    if (n !== null) out.push(n);
  }
  return out;
}

/** When the rate confirmation clock starts: the load's first status change to booked, else its creation. */
export function bookedAt(load: { created_at: string }, statusEvents: readonly { field: string; to_status: string; occurred_at: string }[]): string {
  let first: string | null = null;
  for (const e of statusEvents) {
    if (e.field === "status" && e.to_status === "booked" && (first === null || Date.parse(e.occurred_at) < Date.parse(first))) first = e.occurred_at;
  }
  return first ?? load.created_at;
}
