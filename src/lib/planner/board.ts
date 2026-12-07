// The Planner board (Phase 9): one row per driver with the week's loads as
// bars, the loads without a driver on the side, and the header's counts.
// Built from the two planner views (migration 0014); the clock and the zones
// are parameters. Pure.
import { formatDayTime, formatWindow, todayIn } from "@/lib/format/datetime";
import { formatStopWindow } from "@/lib/loads/fcfs";
import { driverRefusal, expiredDriverPapers } from "@/lib/loads/assign-rules";
import { LOAD_STATUSES } from "@/lib/loads/model";
import { equipmentTypeText } from "@/lib/trailers/model";
import type { LoadStatus, PlannerDriverDetails, PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import type { StatusTone } from "@/components/ui/status-dot";
import { barFace, type BarFace } from "./bar-face";
import { driverBoardStatus, driverBoardStatusInfo, locationText, type DriverBoardState, type DriverBoardStatus } from "./driver-status";
import { homeTimeOn, homeTimeText, overlaps, tripDays, type DayRange } from "./home-time";
import { packLanes } from "./lanes";
import { inWeek, placeOnWeek, tripSpan, type Span } from "./span";

/** A driver's loads that are planned or under way, and delivered ones (shown muted). Booked loads have no driver; cancelled ones are not read. */
export const BOARD_STATUSES: readonly LoadStatus[] = ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered"];

export type BarTone = (typeof LOAD_STATUSES)[number]["tone"];

export interface PlannerBar {
  loadId: string;
  loadNumber: string;
  status: LoadStatus;
  statusLabel: string;
  /** The status's tone in the loads list. */
  tone: BarTone;
  /** Delivered: drawn quieter. */
  muted: boolean;
  /** "Chicago, IL → Columbus, OH". */
  route: string;
  /** The span in the room's zone: "Mon 11/16 08:00 – Tue 11/17 14:00". */
  dates: string;
  /** The accessible name: number, route, dates, status, and where the trip goes on beyond the week. */
  label: string;
  /** The visible text for the bar's width (barFace): the number, its tail, or nothing. */
  face: BarFace;
  /** The trip span itself in ms (tripSpan), unclipped and unwidened: the phone's day view reads it (day.ts). */
  start: number;
  end: number;
  from: number;
  to: number;
  before: boolean;
  after: boolean;
  lane: number;
  /** Colleague point 6: the trip's days touch one of the driver's home periods (decision 466: marked, not refused). */
  conflict: boolean;
}

/** A home time period of the driver on the week (0051), drawn behind the loads. */
export interface PlannerHomeBar {
  id: string;
  startsOn: string;
  endsOn: string;
  note: string | null;
  /** Whole days: Monday is 0, and `to` is the day after the last one. */
  from: number;
  to: number;
  before: boolean;
  after: boolean;
  /** "Home time 12/10–12/14", ", conflicts with a load" when a trip of the driver touches it. */
  label: string;
  conflict: boolean;
}

/** A row of driver_home_time as the board reads it. */
export type PlannerHomeRow = { id: string; driver_id: string; starts_on: string; ends_on: string; note: string | null };

/** A load of a driver without any date (no stops): listed under "No dates" at the row's start. */
export interface PlannerChip {
  loadId: string;
  loadNumber: string;
  label: string;
}

export interface PlannerRow {
  driverId: string;
  driverNumber: string;
  name: string;
  truckUnit: string | null;
  bars: PlannerBar[];
  /** At least 1, so an empty row keeps its height. */
  lanes: number;
  undated: PlannerChip[];
  /** Nothing on the week: no bar and no undated load. */
  free: boolean;
  /**
   * Why this driver cannot be put on a load today ("Can't assign: CDL
   * expired"), by the database's rule (assign-rules.ts), or null. The board
   * offers no "Assign here" on such a row.
   */
  assignBlocked: string | null;
  /** Decisions 11 and 481: an open repair of the driver's truck only warns; shown beside "Assign here" ("Truck in repair"), or null. */
  assignWarning: string | null;
  /** Dispatchers Task 7 (0042): the other seat of the truck, the trailer and its type, the dispatcher. */
  coDriverName: string | null;
  trailerUnit: string | null;
  equipment: string | null;
  dispatcherName: string | null;
  /** "Available Dallas, TX · Thu 12/3 14:00"; "Available now · Tulsa, OK" when that time has come; null without the details. */
  available: string | null;
  /** Colleague point 6: the driver's status today (driver-status.ts), its chip and where the truck is. */
  status: DriverBoardStatus;
  statusLabel: string;
  statusTone: StatusTone;
  /** "Joliet, IL · 12 min", or "No location". */
  location: string;
  homeBars: PlannerHomeBar[];
}

export interface UnassignedLoad {
  loadId: string;
  loadNumber: string;
  route: string;
  customer: string;
  statusLabel: string;
  tone: BarTone;
  /** The first pickup's window in its place's zone, or null without stops. */
  pickup: string | null;
  label: string;
}

export interface PlannerBoard {
  rows: PlannerRow[];
  unassigned: UnassignedLoad[];
  counts: { drivers: number; free: number; unassigned: number };
}

const DASH = "—";

const statusOf = (s: LoadStatus) => LOAD_STATUSES.find((x) => x.value === s) ?? { value: s, label: s, tone: "idle" as const };

/** "Chicago, IL"; a missing city or state reads as "—". */
function place(city: string | null, state: string | null): string {
  if (!city && !state) return DASH;
  return [city, state].filter(Boolean).join(", ");
}

/** "Chicago, IL → Columbus, OH". */
export function routeText(l: Pick<PlannerLoadRow, "first_pickup_city" | "first_pickup_state" | "last_delivery_city" | "last_delivery_state">): string {
  return `${place(l.first_pickup_city, l.first_pickup_state)} → ${place(l.last_delivery_city, l.last_delivery_state)}`;
}

/** Load numbers in numeric order ("2611-00031" before "2611-00105"); the id last. */
const byNumber = (a: { load_number: string; id: string }, b: { load_number: string; id: string }) =>
  a.load_number.localeCompare(b.load_number, "en", { numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function spanText(span: Span, tz: string, now: Date): string {
  const start = new Date(span.start).toISOString();
  return formatWindow(start, span.end === span.start ? null : new Date(span.end).toISOString(), tz, now);
}

/**
 * The board of one week. `drivers`: the room's drivers (planner_driver_list);
 * `loads`: the room's loads read for this week (planner_load_list: the span
 * overlaps the week, or there is none); `boundaries`: plannerWeek's; `tz`:
 * the room's zone, for the bars' dates; `now`: for the year in dates.
 *
 * Rows: every driver, by name (then number), even one with nothing this week.
 * A driver's bar: a load of that driver in BOARD_STATUSES whose span is on
 * the week, clipped to it, packed on lanes (packLanes). A driver's load
 * without dates: a chip. A load of a driver not listed (terminated or
 * archived since) is not shown. A row's assignBlocked is the company rule
 * (assign-rules.ts) on today in `tz`. Unassigned: booked loads without a driver
 * whose span is on the week or that have no dates, by first pickup (undated
 * last), then number.
 */
/** The row's next availability (planner_driver_list, spec §5): where, and when unless it is now or past. */
function availableText(d: Partial<PlannerDriverDetails>, tz: string, now: Date): string | null {
  if (!d.next_available_at) return null;
  const where = d.next_available_city || d.next_available_state ? place(d.next_available_city ?? null, d.next_available_state ?? null) : null;
  if (Date.parse(d.next_available_at) <= now.getTime()) return where ? `Available now · ${where}` : "Available now";
  const when = formatDayTime(d.next_available_at, tz, now);
  return where ? `Available ${where} · ${when}` : `Available ${when}`;
}

/** The week's days as dates in `tz`: Monday … Sunday. */
function weekDays(boundaries: readonly number[], tz: string): string[] {
  return boundaries.slice(0, 7).map((b) => todayIn(tz, new Date(b)));
}

/** A home period on the week as whole-day columns, or null when it is not on the week. */
function placeHome(h: PlannerHomeRow, days: readonly string[]): Pick<PlannerHomeBar, "from" | "to" | "before" | "after"> | null {
  const first = days[0];
  const last = days[days.length - 1];
  if (h.ends_on < first || h.starts_on > last) return null;
  const from = h.starts_on < first ? 0 : days.indexOf(h.starts_on);
  const to = h.ends_on > last ? days.length : days.indexOf(h.ends_on) + 1;
  return { from, to, before: h.starts_on < first, after: h.ends_on > last };
}

const NO_STATE: Omit<DriverBoardState, "driver_id"> = {
  truck_id: null, truck_status: null, truck_in_repair: false, current_load_id: null, current_load_status: null,
  last_delivered_at: null, home_starts_on: null, home_ends_on: null, location_label: null, located_at: null,
};

export function buildBoard(i: {
  drivers: readonly (PlannerDriverRow & Partial<PlannerDriverDetails>)[];
  loads: readonly PlannerLoadRow[];
  /** Colleague point 6: driver_board_state of the room, and its home periods that touch the week. */
  states?: readonly DriverBoardState[];
  homes?: readonly PlannerHomeRow[];
  boundaries: readonly number[];
  tz: string;
  now: Date;
}): PlannerBoard {
  const { boundaries, tz, now } = i;
  const homesOf = new Map<string, PlannerHomeRow[]>();
  for (const h of i.homes ?? []) homesOf.set(h.driver_id, [...(homesOf.get(h.driver_id) ?? []), h]);
  const stateOf = new Map((i.states ?? []).map((st) => [st.driver_id, st]));
  const bars = new Map<string, Omit<PlannerBar, "lane">[]>();
  /** Each driver's trip days on the board, for the home bars' conflict. */
  const tripsOf = new Map<string, DayRange[]>();
  const chips = new Map<string, PlannerChip[]>();
  const pool: { load: PlannerLoadRow; span: Span | null }[] = [];

  for (const load of [...i.loads].sort(byNumber)) {
    const span = tripSpan(load);
    const st = statusOf(load.status);
    const route = routeText(load);
    if (load.driver_id === null) {
      if (load.status === "booked" && (span === null || inWeek(span, boundaries))) pool.push({ load, span });
      continue;
    }
    if (!BOARD_STATUSES.includes(load.status)) continue;
    // Dispatchers Task 7: a team load is on both drivers' rows.
    const crew = load.co_driver_id && load.co_driver_id !== load.driver_id ? [load.driver_id, load.co_driver_id] : [load.driver_id];
    if (span === null) {
      for (const id of crew) {
        const list = chips.get(id) ?? [];
        list.push({ loadId: load.id, loadNumber: load.load_number, label: `${load.load_number}, ${route}, no dates, ${st.label}` });
        chips.set(id, list);
      }
      continue;
    }
    const at = placeOnWeek(span, boundaries);
    if (!at) continue;
    const dates = spanText(span, tz, now);
    const beyond = [at.before ? "continues from the week before" : null, at.after ? "continues into the next week" : null].filter(Boolean);
    const days = load.status === "delivered" ? null : tripDays(load, tz);
    const conflict = days !== null && crew.some((id) => homeTimeOn(homesOf.get(id) ?? [], days) !== null);
    if (days) for (const id of crew) tripsOf.set(id, [...(tripsOf.get(id) ?? []), days]);
    const bar = {
      loadId: load.id,
      loadNumber: load.load_number,
      status: load.status,
      statusLabel: st.label,
      tone: st.tone,
      muted: load.status === "delivered",
      route,
      dates,
      label: [load.load_number, route, dates, st.label, ...beyond, ...(conflict ? ["conflicts with home time"] : [])].join(", "),
      face: barFace(load.load_number, at.to - at.from, Number(at.before) + Number(at.after)),
      start: span.start,
      end: span.end,
      ...at,
      conflict,
    };
    for (const id of crew) bars.set(id, [...(bars.get(id) ?? []), bar]);
  }

  const today = todayIn(tz, now);
  const days = weekDays(boundaries, tz);
  const rows = [...i.drivers]
    .sort((a, b) => a.driver_name.localeCompare(b.driver_name, "en") || a.driver_number.localeCompare(b.driver_number, "en", { numeric: true }))
    .map((d): PlannerRow => {
      const packed = packLanes(bars.get(d.driver_id) ?? [], (b) => b.loadNumber);
      const undated = chips.get(d.driver_id) ?? [];
      const refusal = driverRefusal({
        status: d.driver_status,
        expired: expiredDriverPapers({ cdl_expires_on: d.driver_cdl_expires_on, medical_card_expires_on: d.driver_medical_card_expires_on }, today),
      });
      const st = { driver_id: d.driver_id, ...NO_STATE, ...stateOf.get(d.driver_id) };
      const status = driverBoardStatus(st, today, tz);
      const info = driverBoardStatusInfo(status);
      const trips = tripsOf.get(d.driver_id) ?? [];
      const homeBars = (homesOf.get(d.driver_id) ?? [])
        .map((h): PlannerHomeBar | null => {
          const place = placeHome(h, days);
          if (!place) return null;
          const conflict = trips.some((t) => overlaps(t, { from: h.starts_on, to: h.ends_on }));
          const label = `Home time ${homeTimeText(h)}${conflict ? ", conflicts with a load" : ""}`;
          return { id: h.id, startsOn: h.starts_on, endsOn: h.ends_on, note: h.note, ...place, label, conflict };
        })
        .filter((h): h is PlannerHomeBar => h !== null)
        .sort((a, b) => a.from - b.from);
      // Home time refuses on the placed load's own days (homeBlocks), never from today's status.
      const blocked = refusal?.reason ?? null;
      return {
        driverId: d.driver_id,
        driverNumber: d.driver_number,
        name: d.driver_name,
        truckUnit: d.truck_unit,
        bars: packed.items,
        lanes: Math.max(1, packed.lanes),
        undated,
        free: packed.items.length === 0 && undated.length === 0,
        assignBlocked: blocked ? `Can't assign: ${blocked}` : null,
        assignWarning: st.truck_in_repair ? "Truck in repair" : null,
        coDriverName: d.co_seat_driver_name ?? null,
        trailerUnit: d.trailer_unit ?? null,
        // A room's own type ("custom", 0032) has no label in the view: the trailer unit alone.
        equipment: d.equipment_type && d.equipment_type !== "custom" ? equipmentTypeText(d.equipment_type) : null,
        dispatcherName: d.dispatcher_name ?? null,
        available: availableText(d, tz, now),
        status,
        statusLabel: info.label,
        statusTone: info.tone,
        location: locationText(st, now, tz),
        homeBars,
      };
    });

  const unassigned = pool
    .sort((a, b) => (a.span?.start ?? Number.POSITIVE_INFINITY) - (b.span?.start ?? Number.POSITIVE_INFINITY) || byNumber(a.load, b.load))
    .map(({ load }): UnassignedLoad => {
      const st = statusOf(load.status);
      const route = routeText(load);
      const pickup = load.first_pickup_at ? formatStopWindow(load.first_pickup_at, load.first_pickup_end, load.first_pickup_tz ?? tz, load.first_pickup_fcfs === true, now) : null;
      return {
        loadId: load.id,
        loadNumber: load.load_number,
        route,
        customer: load.customer_name,
        statusLabel: st.label,
        tone: st.tone,
        pickup,
        label: [load.load_number, route, pickup ? `pickup ${pickup}` : "no dates", load.customer_name, st.label].join(", "),
      };
    });

  return { rows, unassigned, counts: { drivers: rows.length, free: rows.filter((r) => r.free).length, unassigned: unassigned.length } };
}
