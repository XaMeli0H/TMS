// Where a load is (spec 5.6, 10а.4): one next step at a time, one step back.
// Pure: "now" is always an argument. The database functions advance_load(),
// step_back_load() and save_load() apply the same rules step for step; the
// cases in status-machine.test.ts are their specification.
//
// The current stop is the first stop without departed_at. "Arrive" stamps its
// arrived_at, "depart" its departed_at; after a departure the next stop decides
// (pickup → en route to shipper, delivery → en route to receiver, none →
// delivered). Telematics never moves a status or stamps a stop (spec 10а.3).
import { greatCircleMiles, isLatLng } from "@/lib/dispatch/distance";
import type { BillingStatus, LoadStatus, StopType } from "@/types/database";

export interface MachineStop {
  id: string;
  stop_type: StopType;
  arrived_at: string | null;
  departed_at: string | null;
}

export interface MachineLoad {
  status: LoadStatus;
  billing_status: BillingStatus;
  driver_id: string | null;
  truck_id: string | null;
  delivered_at: string | null;
  stops: MachineStop[];
  /**
   * When the load entered the status it stands on now, for a status of the
   * trip (TRIP_STATUSES; statusEntry over its history): part of the reference
   * a step's time is judged against (stepReference). Absent or null: not
   * known, or booked / assigned (bookkeeping, never a floor). advance sets it
   * to the stored time of the step; stepBack clears it (the entry of the
   * status it returns to is in the history, not in the state).
   */
  entered_at?: string | null;
}

export type StepAction = "assign" | "start" | "arrive" | "load" | "depart";

/** The next step: its button label, the status it leads to, the stop it acts at (null for assign and start) and the stamp it writes there. */
export interface Step {
  action: StepAction;
  label: string;
  to: LoadStatus;
  stopId: string | null;
  stamp: "arrived_at" | "departed_at" | null;
}

/** An entered step time may be at most this far ahead of now (clock skew, a person typing "now"). */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;

/** An entered step time may be at most this far before now: 60 days (advance_load: interval '1440 hours'). */
export const MAX_PAST_MS = 60 * 24 * 60 * 60_000;

/** Index of the first stop without departed_at; null when every stop has departed (or there are none). */
export function currentStopIndex(stops: readonly MachineStop[]): number | null {
  const i = stops.findIndex((s) => s.departed_at === null);
  return i === -1 ? null : i;
}

/** An ISO instant with an explicit Z or offset: without one, Date.parse would read it in the server's own zone. */
export const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

const ISO_PARTS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-](\d{2})(?::?(\d{2}))?)$/i;

/**
 * An ISO instant with an explicit Z or offset that names a real calendar
 * moment: month 1–12, a day the month has (no rolling 2026-02-30 over to
 * March), hour 0–23, minute and second 0–59, offset at most 14 hours.
 */
export function isIsoInstant(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO_PARTS.exec(v);
  if (!m) return false;
  const [y, mo, d, h, mi, sec] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || sec > 59) return false;
  if (m[7] !== undefined && (Number(m[7]) > 14 || Number(m[8] ?? "0") > 59)) return false;
  return !Number.isNaN(Date.parse(v));
}

/** Milliseconds of an ISO instant with an offset; a RangeError for anything else (a programming error, not a user's input). */
function ms(iso: string): number {
  const t = isIsoInstant(iso) ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) throw new RangeError(`Invalid instant: ${JSON.stringify(iso)}`);
  return t;
}

/**
 * The route a load can travel (review P3): at least one stop, a pickup first
 * and a delivery last. A load whose stops are not such a route does not move
 * from any status, booked included (fix round 1, F2), and does not step back
 * from beyond assigned: the state is refused, not repaired.
 */
export function routeIsValid(stops: readonly { stop_type: StopType }[]): boolean {
  return stops.length >= 2 && stops[0].stop_type === "pickup" && stops[stops.length - 1].stop_type === "delivery";
}

const enRouteTo = (t: StopType): LoadStatus => (t === "pickup" ? "en_route_to_shipper" : "en_route_to_receiver");
const atStop = (t: StopType): LoadStatus => (t === "pickup" ? "at_shipper" : "at_receiver");

export function nextStep(l: MachineLoad): Step | null {
  if (!routeIsValid(l.stops)) return null; // a route that is not pickup first … delivery last does not move
  if (l.status === "booked") return { action: "assign", label: "Mark assigned", to: "assigned", stopId: null, stamp: null };
  if (l.status === "assigned") return { action: "start", label: "Start trip", to: "en_route_to_shipper", stopId: null, stamp: null };
  const i = currentStopIndex(l.stops);
  if (i === null) return null; // delivered, or a state its stops contradict
  const stop = l.stops[i];
  switch (l.status) {
    case "en_route_to_shipper":
    case "en_route_to_receiver":
      if (stop.arrived_at !== null || enRouteTo(stop.stop_type) !== l.status) return null;
      return {
        action: "arrive",
        label: stop.stop_type === "pickup" ? "Arrived at shipper" : "Arrived at receiver",
        to: atStop(stop.stop_type),
        stopId: stop.id,
        stamp: "arrived_at",
      };
    case "at_shipper":
      if (stop.stop_type !== "pickup" || stop.arrived_at === null) return null;
      return { action: "load", label: "Loaded", to: "loaded", stopId: stop.id, stamp: null };
    case "loaded":
    case "at_receiver": {
      if (stop.arrived_at === null || stop.stop_type !== (l.status === "loaded" ? "pickup" : "delivery")) return null;
      const next = l.stops[i + 1];
      if (next === undefined && stop.stop_type !== "delivery") return null; // a load is delivered at a delivery
      const label = next === undefined ? "Mark delivered" : l.status === "loaded" ? "Departed shipper" : "Departed receiver";
      return { action: "depart", label, to: next === undefined ? "delivered" : enRouteTo(next.stop_type), stopId: stop.id, stamp: "departed_at" };
    }
    default:
      return null; // delivered, cancelled
  }
}

/** The latest arrived_at or departed_at on the load, as stored; null when nothing is stamped. */
export function latestStamp(l: MachineLoad): string | null {
  let best: string | null = null;
  for (const s of l.stops) {
    for (const v of [s.arrived_at, s.departed_at]) if (v !== null && (best === null || ms(v) > ms(best))) best = v;
  }
  return best;
}

/**
 * The statuses of the trip itself, from Start trip on. Booked and assigned
 * are bookkeeping (when the dispatcher did it in the system), never a floor
 * for a step's time: a trip can be entered after the fact (exploratory fix
 * wave, A1-1 as changed by the coordinator).
 */
export const TRIP_STATUSES: readonly LoadStatus[] = ["en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered"];

/** A row of the load's status history as statusEntry reads it (load_status_events). */
export interface StatusEvent {
  field: string;
  to_status: string;
  stop_id: string | null;
  note: string | null;
  occurred_at: string;
  recorded_at: string;
}

/**
 * The stop the forward step into the load's current status acted at, by the
 * load's position: none for Start trip (en route to the first stop), the
 * departed stop for en route to a later one, the current stop for at a stop
 * and loaded, the last stop for delivered; undefined when the status is not
 * one of the trip or contradicts the stops.
 */
function entryStop(l: Pick<MachineLoad, "status" | "stops">): string | null | undefined {
  const i = currentStopIndex(l.stops);
  switch (l.status) {
    case "en_route_to_shipper":
    case "en_route_to_receiver":
      return i === null ? undefined : i === 0 ? null : l.stops[i - 1].id;
    case "at_shipper":
    case "loaded":
    case "at_receiver":
      return i === null ? undefined : l.stops[i].id;
    case "delivered":
      return l.stops.at(-1)?.id;
    default:
      return undefined;
  }
}

/**
 * When the load entered the status it stands on now: the occurred_at of the
 * forward status event into that status at the stop of its position
 * (entryStop), the one recorded last (recorded_at, then the order given). A
 * forward event is a status event without a note — a step back always
 * carries one (isStepBack in card.ts) — so a step back is never an entry:
 * after stepping back from "At shipper" the entry of "En route to shipper"
 * is still Start trip. Null for booked, assigned, cancelled, or without such
 * an event. advance_load (0008) reads the history the same way.
 */
export function statusEntry(l: Pick<MachineLoad, "status" | "stops">, events: readonly StatusEvent[]): string | null {
  if (!TRIP_STATUSES.includes(l.status)) return null;
  const stop = entryStop(l);
  if (stop === undefined) return null;
  let best: StatusEvent | null = null;
  for (const e of events) {
    if (e.field !== "status" || e.note !== null || e.to_status !== l.status || e.stop_id !== stop) continue;
    if (best === null || ms(e.recorded_at) >= ms(best.recorded_at)) best = e;
  }
  return best?.occurred_at ?? null;
}

/**
 * What a step's time is judged against: the latest of every stop stamp and
 * the entry of the current status (entered_at, only for a status of the
 * trip); null when there is neither (a booked or assigned load, a trip with
 * no history known).
 */
export function stepReference(l: MachineLoad): string | null {
  const stamp = latestStamp(l);
  const entry = TRIP_STATUSES.includes(l.status) ? (l.entered_at ?? null) : null;
  if (stamp === null) return entry;
  if (entry === null) return stamp;
  return ms(entry) > ms(stamp) ? entry : stamp;
}

const MINUTE_MS = 60_000;
const minuteOf = (t: number) => Math.floor(t / MINUTE_MS);

/**
 * A step's time `at` against the load and `now`, in this order: more than 5
 * minutes after now is time_in_future; a minute earlier than the reference's
 * minute (stepReference) is time_before_previous — times are typed in whole
 * minutes, so the reference's own minute is accepted; more than 60 days
 * before now is time_too_old. An accepted time is stored as: the reference
 * when it is before it (the same minute), now when it is after now (within
 * the tolerance), else as given. So the times of a load's chain never
 * decrease, and none is later than the moment it was recorded. A string that
 * is not a finite instant with a zone is a RangeError.
 */
export function stepTime(
  l: MachineLoad,
  at: string,
  now: string,
): { ok: true; at: string } | { ok: false; code: "time_in_future" | "time_before_previous" | "time_too_old" } {
  const t = ms(at);
  const n = ms(now);
  if (t > n + FUTURE_TOLERANCE_MS) return { ok: false, code: "time_in_future" };
  const ref = stepReference(l);
  const r = ref === null ? null : ms(ref);
  if (r !== null && minuteOf(t) < minuteOf(r)) return { ok: false, code: "time_before_previous" };
  if (t < n - MAX_PAST_MS) return { ok: false, code: "time_too_old" };
  let stored = Math.min(t, n);
  if (r !== null && stored < r) stored = r;
  return { ok: true, at: stored === t ? at : new Date(stored).toISOString() };
}

/** Why `at` cannot be a step's time (stepTime), or null. */
export function stepTimeProblem(l: MachineLoad, at: string, now: string): "time_in_future" | "time_before_previous" | "time_too_old" | null {
  const r = stepTime(l, at, now);
  return r.ok ? null : r.code;
}

/**
 * The next step taken at `at` (the time a person entered; default now). The
 * time is checked first, for every step, stamped or not (stepTime); then that
 * a step exists; then the crew (every status after booked needs a driver and
 * a truck, loads_crew_required). The stamp, delivered_at and entered_at take
 * the stored time.
 */
export function advance(
  l: MachineLoad,
  at: string,
  now: string,
): { ok: true; load: MachineLoad; step: Step } | { ok: false; code: "crew_required" | "no_next_step" | "time_in_future" | "time_before_previous" | "time_too_old" } {
  const time = stepTime(l, at, now);
  if (!time.ok) return { ok: false, code: time.code };
  const step = nextStep(l);
  if (step === null) return { ok: false, code: "no_next_step" };
  if (l.driver_id === null || l.truck_id === null) return { ok: false, code: "crew_required" };
  const stored = time.at;
  const stops = l.stops.map((s) => (step.stamp !== null && s.id === step.stopId ? { ...s, [step.stamp]: stored } : { ...s }));
  return {
    ok: true,
    load: { ...l, status: step.to, delivered_at: step.to === "delivered" ? stored : l.delivered_at, entered_at: TRIP_STATUSES.includes(step.to) ? stored : null, stops },
    step,
  };
}

// ── Decision 12 (2026-11-17): a step faster than a truck can drive is asked, not refused ──

/** A leg shorter than this many straight-line miles is never asked about. */
export const TOO_FAST_MIN_MILES = 50;
/** The speed no leg is driven faster than, door to door. */
export const TOO_FAST_MPH = 75;

/** A stop's place as the rule reads it (null coordinates: unknown). */
export interface LegPlace {
  lat: number | null;
  lng: number | null;
  name: string;
}

/**
 * Whether `step`, taken by advance and stored at `storedAt`, is "too fast" —
 * the rule advance_load applies in step 4b (migration 0027): an arrival at a
 * stop after the departure from the previous stop, both places with
 * coordinates (`places`, aligned with `l.stops`), at least TOO_FAST_MIN_MILES
 * apart in a straight line (greatCircleMiles), sooner than miles / TOO_FAST_MPH
 * hours after that departure. Then the whole minutes, the rounded miles and the
 * previous place's name (the database's DETAIL "<minutes>;<miles>;<name>");
 * null otherwise. The first stop, steps at one stop (loaded, departed) and
 * places without coordinates are never asked. `l` is the load before the step.
 */
export function tooFastStep(l: MachineLoad, step: Step, storedAt: string, places: readonly (LegPlace | null)[]): { minutes: number; miles: number; previous: string } | null {
  if (step.stamp !== "arrived_at" || step.stopId === null) return null;
  const i = l.stops.findIndex((s) => s.id === step.stopId);
  if (i < 1) return null;
  const departed = l.stops[i - 1].departed_at;
  const a = places[i - 1];
  const b = places[i];
  if (departed === null || !a || !b || !isLatLng(a) || !isLatLng(b)) return null;
  const miles = greatCircleMiles(a, b);
  const minutes = (ms(storedAt) - ms(departed)) / 60_000;
  if (!(miles >= TOO_FAST_MIN_MILES && minutes < (miles / TOO_FAST_MPH) * 60)) return null;
  return { minutes: Math.floor(Math.max(0, minutes)), miles: Math.round(miles), previous: a.name };
}

/** "<minutes>;<miles>;<name>" (the database's DETAIL of step_too_fast) read back; null for anything else. */
export function parseTooFast(detail: unknown): { minutes: number; miles: number; previous: string } | null {
  if (typeof detail !== "string") return null;
  const m = /^(\d{1,9});(\d{1,9});([\s\S]*)$/.exec(detail);
  return m ? { minutes: Number(m[1]), miles: Number(m[2]), previous: m[3] } : null;
}

/** "This is 12 min after the departure from Prairie Foods DC for a 380-mile leg. Use the real time?" */
export function tooFastQuestion(t: { minutes: number; miles: number; previous: string }): string {
  const after = t.previous.trim() === "" ? "the previous stop" : `the departure from ${t.previous.trim()}`;
  return `This is ${t.minutes.toLocaleString("en-US")} min after ${after} for a ${t.miles.toLocaleString("en-US")}-mile leg. Use the real time?`;
}

type Back = { ok: true; load: MachineLoad; to: LoadStatus; stopId: string | null } | { ok: false; code: "no_previous_step" | "billing_started" | "driver_inactive" | "asset_archived" };

/** What crewProblem reads: the driver's status and archive, the units' archive. */
export type CrewState = Parameters<typeof crewProblem>[0];

const NO_PREVIOUS = { ok: false, code: "no_previous_step" } as const;

/**
 * Undo the last step only, clearing exactly what it stamped. Refused once
 * billing has started (billing_status other than not_ready), and from booked
 * or cancelled (cancelling is not a step; spec 5.6 lets a load step back one
 * status, not out of cancelled).
 *
 * A delivered load returns to an active status only with crew that can haul
 * it (fix round 2, ruling 1): with `crew` given, a terminated or archived
 * driver or an archived unit refuses it with the advance's codes
 * (crewProblem), after the machine's own refusals — as step_back_load does.
 * A step back between active statuses, or to booked, is not judged by the
 * crew: the load is already on the road with it.
 */
export function stepBack(l: MachineLoad, crew: CrewState | null = null): Back {
  if (l.status === "booked" || l.status === "cancelled") return NO_PREVIOUS;
  if (l.billing_status !== "not_ready") return { ok: false, code: "billing_started" };
  const back = (to: LoadStatus, stopId: string | null, clear: "arrived_at" | "departed_at" | null): Back => ({
    ok: true,
    to,
    stopId,
    load: {
      ...l,
      status: to,
      delivered_at: null,
      entered_at: null,
      stops: l.stops.map((s) => (clear !== null && s.id === stopId ? { ...s, [clear]: null } : { ...s })),
    },
  });
  if (l.status === "assigned") return back("booked", null, null);
  if (!routeIsValid(l.stops)) return NO_PREVIOUS; // only a valid route is ever on the road

  const i = currentStopIndex(l.stops);
  switch (l.status) {
    case "en_route_to_shipper":
    case "en_route_to_receiver": {
      // The step that led here was the departure from the stop before the current one, or "start".
      if (i === null || l.stops[i].arrived_at !== null || l.stops[i].stop_type !== (l.status === "en_route_to_shipper" ? "pickup" : "delivery")) return NO_PREVIOUS;
      if (i === 0) return back("assigned", null, null);
      const prev = l.stops[i - 1];
      return back(prev.stop_type === "pickup" ? "loaded" : "at_receiver", prev.id, "departed_at");
    }
    case "at_shipper":
    case "at_receiver": {
      if (i === null || l.stops[i].arrived_at === null || atStop(l.stops[i].stop_type) !== l.status) return NO_PREVIOUS;
      return back(enRouteTo(l.stops[i].stop_type), l.stops[i].id, "arrived_at");
    }
    case "loaded": {
      if (i === null || l.stops[i].arrived_at === null || l.stops[i].stop_type !== "pickup") return NO_PREVIOUS;
      return back("at_shipper", l.stops[i].id, null);
    }
    case "delivered": {
      const last = l.stops.at(-1);
      if (i !== null || last === undefined) return NO_PREVIOUS;
      const problem = crew ? crewProblem(crew) : null;
      if (problem) return { ok: false, code: problem };
      return back(last.stop_type === "pickup" ? "loaded" : "at_receiver", last.id, "departed_at");
    }
    default:
      return NO_PREVIOUS;
  }
}

/** Cancel is allowed from every status before delivered (spec 5.6). */
export function canCancel(status: LoadStatus): boolean {
  return status !== "delivered" && status !== "cancelled";
}

/**
 * What stops the load's crew from taking the next step (Review Focus 5): a
 * terminated or archived driver, else an archived truck or trailer.
 */
export function crewProblem(c: {
  driver_status: string | null;
  driver_archived_at: string | null;
  truck_archived_at: string | null;
  trailer_archived_at: string | null;
}): "driver_inactive" | "asset_archived" | null {
  if (c.driver_status === "terminated" || c.driver_archived_at !== null) return "driver_inactive";
  if (c.truck_archived_at !== null || c.trailer_archived_at !== null) return "asset_archived";
  return null;
}

/**
 * How many leading stops are fixed in position and type (Review Focus 3):
 * none while booked or assigned; every stop once delivered or cancelled;
 * otherwise every stop up to and including the current one. Of those, a stop
 * with arrived_at also keeps its place.
 */
export function lockedStopCount(l: MachineLoad): number {
  if (l.status === "booked" || l.status === "assigned") return 0;
  if (l.status === "delivered" || l.status === "cancelled") return l.stops.length;
  const i = currentStopIndex(l.stops);
  return i === null ? l.stops.length : i + 1;
}

/**
 * Field errors of an edit of the stops (`after`, in the posted order) against
 * the stored load. The first lockedStopCount stops must stay first, in the
 * same order (no removal, no insertion before the current stop): otherwise
 * `{ stops: "stop_locked" }` alone. Each of them keeps its type, and a stop
 * already arrived at keeps its place: `stops.<i>.stop_type` / `.place_id`.
 * A delivered or cancelled load takes no new stop. A locked stop's id may not
 * appear at another position (`{ stops: "stop_locked" }`); an id the load does
 * not have, or the same id twice, is `{ stops: "stops_invalid" }`.
 */
export function validateStopEdit(
  before: MachineLoad & { stops: (MachineStop & { place_id: string })[] },
  after: readonly { id: string | null; stop_type: StopType; place_id: string }[],
): Record<string, string> {
  const n = lockedStopCount(before);
  const closed = before.status === "delivered" || before.status === "cancelled";
  if (after.length < n || (closed && after.length !== n)) return { stops: "stop_locked" };
  for (let i = 0; i < n; i++) if (after[i].id !== before.stops[i].id) return { stops: "stop_locked" };
  // A locked stop appears only at its own position (review P2).
  const lockedIds = new Set(before.stops.slice(0, n).map((s) => s.id));
  for (let i = n; i < after.length; i++) if (after[i].id !== null && lockedIds.has(after[i].id as string)) return { stops: "stop_locked" };
  // Every posted id is one of this load's stops, at most once; non-locked ones may move among the non-locked positions.
  const known = new Set(before.stops.map((s) => s.id));
  const seen = new Set<string>();
  for (const a of after) {
    if (a.id === null) continue;
    if (!known.has(a.id) || seen.has(a.id)) return { stops: "stops_invalid" };
    seen.add(a.id);
  }
  const errors: Record<string, string> = {};
  for (let i = 0; i < n; i++) {
    const was = before.stops[i];
    if (after[i].stop_type !== was.stop_type) errors[`stops.${i}.stop_type`] = "stop_locked";
    if (was.arrived_at !== null && after[i].place_id !== was.place_id) errors[`stops.${i}.place_id`] = "stop_locked";
  }
  return errors;
}
