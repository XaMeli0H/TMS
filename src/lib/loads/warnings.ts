// What a dispatcher should know about a load before it rolls (fix wave D,
// D-1 and D-2): a driver who is not active or whose CDL or medical card has
// expired or expires soon, a truck or trailer that is not in service or whose
// papers have expired or expire soon, a banned place on the route, a driver or
// unit that is also on another load. These lines block nothing themselves.
// Since the company rules (2026-11-16) the database refuses to PUT a driver
// who is not active, an expired CDL, medical card, annual inspection or
// registration, or a banned place on a load (assign-rules.ts,
// sync_load_assignment, check_load_stop_place); a load that got them earlier,
// or whose paper expired or place was banned afterwards, keeps these lines
// and still advances. Pure: the facts are the card's own (load_list,
// load_stop_list).
import { formatDate, todayIn } from "@/lib/format/datetime";
import { daysUntil, EXPIRY_WARN_DAYS } from "@/lib/masterdata/expiry";
import type { CrewCompliance, LoadListRow, LoadRef, LoadStatus } from "@/types/database";
import { paperInSentence } from "@/lib/safety/model"; // Safety (Phase 7)
import { ACTIVE_STATUSES } from "./model";
import { loadRefs, loadStatusWords, statusNote } from "./pickers";
import type { LoadDetail } from "./types";

export interface LoadWarning {
  /** "bad" for a banned place and an expired CDL or medical card; "warn" for the rest. */
  tone: "warn" | "bad";
  /** One short sentence that names the person, unit or place (and the date). */
  text: string;
  /** The other loads a busy line names: each number appears in `text` and links to it. */
  links?: { id: string; number: string }[];
}

/** The statuses whose card shows warnings: booked, assigned and under way. */
const SHOWN: readonly LoadStatus[] = ["booked", ...ACTIVE_STATUSES];

/**
 * The calendar day (YYYY-MM-DD) the load's last delivery window ends, in the
 * delivery place's zone: the end of the window, else its start; null without
 * a delivery.
 */
export function lastDeliveryDay(d: LoadDetail, roomTz: string): string | null {
  const deliveries = d.stops.filter((s) => s.stop_type === "delivery");
  const last = deliveries.length ? deliveries.reduce((a, b) => (b.sequence > a.sequence ? b : a)) : null;
  if (last) return todayIn(last.place_timezone || roomTz, new Date(last.appointment_end ?? last.appointment_start));
  const at = d.load.last_delivery_end ?? d.load.last_delivery_at;
  return at ? todayIn(d.load.last_delivery_tz ?? roomTz, new Date(at)) : null;
}

/**
 * A dated paper: expired before `today` ("CDL expired Oct 1, 2025"), or valid
 * today but ending before the last delivery day ("CDL expires Nov 20, 2026,
 * before delivery"), or, with `soon` (CDL, medical card, annual inspection,
 * registration: company rules), ending within EXPIRY_WARN_DAYS days of today
 * ("CDL expires Dec 1, 2026"); null otherwise. One line per paper: the first
 * that applies. A paper is good through its date.
 */
function paper(who: string, what: string, date: string | null | undefined, today: string, deliveryDay: string | null, expiredTone: LoadWarning["tone"], soon = false): LoadWarning | null {
  if (!date) return null;
  if (date < today) return { tone: expiredTone, text: `${who}: ${what} expired ${formatDate(date)}` };
  if (deliveryDay !== null && date < deliveryDay) return { tone: "warn", text: `${who}: ${what} expires ${formatDate(date)}, before delivery` };
  if (soon && daysUntil(date, today) <= EXPIRY_WARN_DAYS) return { tone: "warn", text: `${who}: ${what} expires ${formatDate(date)}` };
  return null;
}

// ── Safety (Phase 7): the crew's Safety papers (load_list *_compliance), by the rule and words of CDL and inspection ──
/** One line per live Safety paper of a crew member that has expired or ends before delivery (paper()); [] without any. */
function safetyPapers(who: string, items: CrewCompliance[] | undefined, today: string, deliveryDay: string | null, expiredTone: LoadWarning["tone"]): (LoadWarning | null)[] {
  if (!Array.isArray(items)) return [];
  return items.map((c) => paper(who, paperInSentence(c.kind, c.title), c.expires_on, today, deliveryDay, expiredTone));
}
// ── end Safety ──

/** How many other loads a busy line names before "and N more". */
export const BUSY_NAMED_MAX = 3;

/** "A", "A and B", "A, B and C". */
function series(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * "Victor Okafor is also on 2611-00016 (loaded)", "… on 2611-00016 (loaded)
 * and 2611-00019 (assigned)", up to BUSY_NAMED_MAX loads by number, then
 * "and N more"; null for none. `chained` loads (queued with this one on its
 * truck, queueChain) are planned in turn, not a conflict: left out.
 */
function busy(who: string, refs: LoadRef[] | undefined, chained: ReadonlySet<string>): LoadWarning | null {
  const list = loadRefs(refs).filter((r) => !chained.has(r.id));
  if (list.length === 0) return null;
  const named = list.length <= BUSY_NAMED_MAX ? list : list.slice(0, BUSY_NAMED_MAX);
  const parts = named.map((r) => `${r.load_number} (${loadStatusWords(r.status)})`);
  if (list.length > named.length) parts.push(`${list.length - named.length} more`);
  return { tone: "warn", text: `${who} is also on ${series(parts)}`, links: named.map((r) => ({ id: r.id, number: r.load_number })) };
}

/** The crew's lines, driver, truck, trailer; the "is also on" lines apart (they come last). */
function crewWarnings(l: LoadListRow, today: string, deliveryDay: string | null, chained: ReadonlySet<string>): { own: (LoadWarning | null)[]; busy: (LoadWarning | null)[] } {
  const out: (LoadWarning | null)[] = [];
  const also: (LoadWarning | null)[] = [];
  if (l.driver_id !== null) {
    const name = l.driver_name ?? "Driver";
    const note = statusNote("driver", l.driver_status);
    out.push(note ? { tone: "warn", text: `${name}: status ${note}` } : null);
    out.push(paper(name, "CDL", l.driver_cdl_expires_on, today, deliveryDay, "bad", true));
    out.push(paper(name, "medical card", l.driver_medical_card_expires_on, today, deliveryDay, "bad", true));
    out.push(...safetyPapers(name, l.driver_compliance, today, deliveryDay, "bad")); // Safety (Phase 7)
    also.push(busy(name, l.driver_other_loads, chained));
  }
  if (l.truck_id !== null) {
    const name = `Truck ${l.truck_unit ?? ""}`.trim();
    // Decision 11: "needs repair" beside the open repair's own line is one fact, said once (that line).
    const note = l.truck_status === "needs_repair" && l.truck_open_repair ? null : statusNote("truck", l.truck_status);
    out.push(note ? { tone: "warn", text: `${name}: status ${note}` } : null);
    out.push(paper(name, "annual inspection", l.truck_inspection_expires_on, today, deliveryDay, "warn", true));
    out.push(paper(name, "registration", l.truck_registration_expires_on, today, deliveryDay, "warn", true));
    out.push(...safetyPapers(name, l.truck_compliance, today, deliveryDay, "warn")); // Safety (Phase 7)
    also.push(busy(name, l.truck_other_loads, chained));
  }
  if (l.trailer_id !== null) {
    const name = `Trailer ${l.trailer_unit ?? ""}`.trim();
    const note = l.trailer_status === "needs_repair" && l.trailer_open_repair ? null : statusNote("trailer", l.trailer_status);
    out.push(note ? { tone: "warn", text: `${name}: status ${note}` } : null);
    out.push(paper(name, "annual inspection", l.trailer_inspection_expires_on, today, deliveryDay, "warn", true));
    out.push(paper(name, "registration", l.trailer_registration_expires_on, today, deliveryDay, "warn", true));
    out.push(...safetyPapers(name, l.trailer_compliance, today, deliveryDay, "warn")); // Safety (Phase 7)
    also.push(busy(name, l.trailer_other_loads, chained));
  }
  return { own: out, busy: also };
}

// ── Maintenance (Phase 8): a truck or trailer with an open repair ──
// load_list's truck_open_repair / trailer_open_repair (unit_open_repair in
// migration 0013: in service, or urgent and not closed). A loads viewer sees
// the line of his own load's units without the maintenance right.

/** The longest problem text a warning quotes; longer ones end in "…". */
const REPAIR_TEXT_MAX = 80;

/** "Truck 1031 has an open repair: Air leak at the left brake chamber" for the truck, then the trailer. */
function repairWarnings(l: LoadListRow): LoadWarning[] {
  const out: LoadWarning[] = [];
  const line = (name: string, r: LoadListRow["truck_open_repair"]) => {
    if (!r || typeof r.problem !== "string") return;
    const p = r.problem.trim();
    const text = p.length > REPAIR_TEXT_MAX ? `${p.slice(0, REPAIR_TEXT_MAX - 1).trimEnd()}…` : p;
    out.push({ tone: "warn", text: `${name} has an open repair: ${text}` });
  };
  if (l.truck_id !== null) line(`Truck ${l.truck_unit ?? ""}`.trim(), l.truck_open_repair);
  if (l.trailer_id !== null) line(`Trailer ${l.trailer_unit ?? ""}`.trim(), l.trailer_open_repair);
  return out;
}
// ── end Maintenance ──

/**
 * The load's warnings in a fixed order (R-6): the danger lines first (banned
 * places by stop, then an expired CDL or medical card), then the driver's
 * status (and papers ending before delivery), then the truck's and the
 * trailer's lines, then the units' open repairs (Maintenance), then the "is
 * also on" lines (driver, truck, trailer).
 * [] for a delivered or cancelled load. `today` is todayIn(room zone);
 * `roomTz` is the fallback zone of a delivery day. `chained`: the loads queued
 * with this one on its truck (queueChain), left out of the "is also on" lines.
 */
export function loadWarnings(d: LoadDetail, today: string, roomTz: string, chained: readonly string[] = []): LoadWarning[] {
  if (!SHOWN.includes(d.load.status)) return [];
  const deliveryDay = lastDeliveryDay(d, roomTz);
  const crew = crewWarnings(d.load, today, deliveryDay, new Set(chained));
  const banned: LoadWarning[] = [];
  const count = { pickup: 0, delivery: 0 };
  for (const s of [...d.stops].sort((a, b) => a.sequence - b.sequence)) {
    count[s.stop_type] += 1;
    if (s.place_is_banned) banned.push({ tone: "bad", text: `${s.stop_type === "pickup" ? "Pickup" : "Delivery"} ${count[s.stop_type]}, ${s.place_name}, is banned` });
  }
  const own = crew.own.filter((w): w is LoadWarning => w !== null);
  const busyLines = crew.busy.filter((w): w is LoadWarning => w !== null);
  // Maintenance (Phase 8): the units' open repairs come after their own lines, before the "is also on" lines.
  const repairLines = repairWarnings(d.load);
  return [...banned, ...own.filter((w) => w.tone === "bad"), ...own.filter((w) => w.tone === "warn"), ...repairLines, ...busyLines];
}
