// The load form's state (spec 5.6–5.7): customer, stops with their places,
// crew, miles with their "typed by hand" flags, and charges. The client island
// keeps it above EntityForm, so a failed save (which remounts the fields)
// never loses a row, a picked place or a typed value. Pure: the client form
// and its tests import it; nothing server-only.
//
// Miles are estimated by the server (estimateLoadRoute: road legs from Apple,
// straight legs as the fallback); the model only keeps the latest answer and
// whether one is on its way. saveLoad recomputes untouched miles itself.
import type { ComboOption } from "@/components/ui/combobox";
import { crewFromTruck } from "@/lib/dispatchers/defaults";
import { utcToZonedLocal } from "@/lib/format/datetime";
import { formatCents, parseDollarsToCents } from "@/lib/format/money";
import { timezoneLabel } from "@/lib/places/model";
import type { ChargeKind, StopType } from "@/types/database";
import { rowIndexes } from "./form";
import { CHARGE_KINDS, inactiveMemberLabel, MAX_CHARGES, MAX_STOPS } from "./model";
import { chargesTotalCents } from "./money";
import { activeFirst, driverOption, unitOption } from "./pickers";
import { lockedStopCount } from "./status-machine";
import { MAX_CHARGE_CENTS } from "./validate";
import type { LoadDetail, LoadFormOptions, PlaceOption } from "./types";

/** "type": the current stop, its type is fixed; "place": reached, type and place fixed (lockedStopCount). */
export type StopLock = "none" | "type" | "place";

export interface StopRow {
  /** Stable React key; never posted. */
  key: string;
  id: string | null;
  stop_type: StopType;
  place: PlaceOption | null;
  /** "YYYY-MM-DDTHH:mm" in the place's zone, as typed. */
  start_local: string;
  end_local: string;
  /** First come, first served: the times are opening hours (0046). */
  fcfs: boolean;
  reference: string;
  notes: string;
  locked: StopLock;
  /** A rate confirmation's address for a stop whose place was not matched: the place search starts with it (Task 8). */
  address_query?: string;
}

export interface ChargeRow {
  key: string;
  id: string | null;
  kind: ChargeKind;
  /** Dollars as typed ("1,250.00"); the server parses it. */
  amount: string;
  description: string;
}

export interface LoadFormModel {
  customer: { id: string; name: string } | null;
  driver_id: string;
  /** 0042: the team's second driver ("" for none); never the driver, never without one. */
  co_driver_id: string;
  truck_id: string;
  trailer_id: string;
  /** The truck, trailer or co-driver was changed by hand: a new driver no longer refills them. */
  equipmentTouched: boolean;
  stops: StopRow[];
  charges: ChargeRow[];
  loaded_mi: string;
  empty_mi: string;
  loadedTouched: boolean;
  emptyTouched: boolean;
  loadedHint: string | null;
  emptyHint: string | null;
  /** The server's latest estimate (null before the first answer). */
  est: MilesEstimate | null;
  /** idle: no question open; pending: the stops or the truck changed and the server is asked; failed: the last question failed. */
  estState: "idle" | "pending" | "failed";
  /** Delivered: every stop is fixed and none can be added (validateStopEdit). */
  closed: boolean;
  /** Counter for the keys of new rows. */
  nextKey: number;
}

export const ESTIMATE_HINT = "Estimate from the route";
export const CALCULATING_HINT = "Calculating…";
export const ESTIMATE_FAILED_HINT = "Could not estimate miles";
export type MilesEstimate = { loaded_mi: number | null; empty_mi: number | null };
const noCoordinatesHint = (name: string) => `No estimate: ${name} has no coordinates.`;

type TextField = "start_local" | "end_local" | "reference" | "notes";

/** "Pacific time" for America/Los_Angeles. */
export function zoneLabel(tz: string): string {
  return `${timezoneLabel(tz)} time`;
}

/** Cents as the amount field shows them: 650000 → "6,500.00". */
const centsText = (cents: number) => formatCents(cents).replace("$", "");

const CHARGE_VALUES: readonly string[] = CHARGE_KINDS.map((c) => c.value);

// ── Miles ──────────────────────────────────────────────────────────────────

/** The first place without coordinates on the loaded route; null while a row has no place. */
function loadedMissing(stops: readonly StopRow[]): string | null {
  if (stops.length < 2 || stops.some((s) => s.place === null)) return null;
  return stops.find((s) => s.place !== null && (s.place.lat === null || s.place.lng === null))?.place?.name ?? null;
}

/** The first pickup's place when it has no coordinates and the truck has a last drop. */
function emptyMissing(stops: readonly StopRow[], truckId: string, o: LoadFormOptions): string | null {
  const pickup = stops.find((s) => s.stop_type === "pickup");
  const lastDrop = o.trucks.find((t) => t.id === truckId)?.last_drop ?? null;
  if (!pickup?.place || lastDrop === null) return null;
  return pickup.place.lat === null || pickup.place.lng === null ? pickup.place.name : null;
}

function hint(m: LoadFormModel, touched: boolean, value: string, missing: string | null): string | null {
  if (touched) return null;
  if (m.estState === "pending") return CALCULATING_HINT;
  if (m.estState === "failed") return ESTIMATE_FAILED_HINT;
  if (value !== "") return ESTIMATE_HINT;
  return missing !== null ? noCoordinatesHint(missing) : null;
}

/** Hints of the miles as they are, without changing them. */
function withHints(m: LoadFormModel, o: LoadFormOptions): LoadFormModel {
  return {
    ...m,
    loadedHint: hint(m, m.loadedTouched, m.loaded_mi, loadedMissing(m.stops)),
    emptyHint: hint(m, m.emptyTouched, m.empty_mi, emptyMissing(m.stops, m.truck_id, o)),
  };
}

const milesText = (mi: number | null) => (mi === null ? "" : String(mi));

/**
 * The server's estimate: untouched miles take it, typed miles never change.
 * `est` null means "asked, no answer yet": the fields keep their values and
 * untouched ones say "Calculating…".
 */
export function reestimate(m: LoadFormModel, est: MilesEstimate | null, o: LoadFormOptions): LoadFormModel {
  if (est === null) return withHints({ ...m, estState: "pending" }, o);
  return withHints(
    {
      ...m,
      est,
      estState: "idle",
      loaded_mi: m.loadedTouched ? m.loaded_mi : milesText(est.loaded_mi),
      empty_mi: m.emptyTouched ? m.empty_mi : milesText(est.empty_mi),
    },
    o,
  );
}

/** The estimate call failed: the fields keep their values, untouched ones say so. */
export function estimateFailed(m: LoadFormModel, o: LoadFormOptions): LoadFormModel {
  return withHints({ ...m, estState: "failed" }, o);
}

/** What the route depends on: the places in order, the stop types and the truck. The form asks the server again when it changes. */
export function routeKey(m: LoadFormModel): string {
  return JSON.stringify([m.truck_id, m.stops.map((s) => [s.stop_type, s.place?.id ?? null])]);
}

/** After a change: a new route key asks for a new estimate (pending); otherwise only the hints follow. */
function routeChanged(prev: LoadFormModel, next: LoadFormModel, o: LoadFormOptions): LoadFormModel {
  return routeKey(prev) === routeKey(next) ? withHints(next, o) : reestimate(next, null, o);
}

/** Clearing a typed field returns it to the latest estimate (empty before the first answer). */
function untouch(m: LoadFormModel, k: "loaded_mi" | "empty_mi", o: LoadFormOptions): LoadFormModel {
  const value = m.est === null ? "" : milesText(m.est[k]);
  return withHints(k === "loaded_mi" ? { ...m, loadedTouched: false, loaded_mi: value } : { ...m, emptyTouched: false, empty_mi: value }, o);
}

/** Typed loaded miles; an empty field returns to the estimate. */
export function withLoadedMi(m: LoadFormModel, text: string, o: LoadFormOptions): LoadFormModel {
  return text.trim() === "" ? untouch(m, "loaded_mi", o) : withHints({ ...m, loaded_mi: text, loadedTouched: true }, o);
}

/** Typed empty miles; an empty field returns to the estimate. */
export function withEmptyMi(m: LoadFormModel, text: string, o: LoadFormOptions): LoadFormModel {
  return text.trim() === "" ? untouch(m, "empty_mi", o) : withHints({ ...m, empty_mi: text, emptyTouched: true }, o);
}

// ── Stops ──────────────────────────────────────────────────────────────────

/** Sets the rows; a changed route asks the server for new miles. */
export function withStops(m: LoadFormModel, stops: StopRow[], o: LoadFormOptions): LoadFormModel {
  return routeChanged(m, { ...m, stops }, o);
}

function emptyStop(key: string, stop_type: StopType): StopRow {
  return { key, id: null, stop_type, place: null, start_local: "", end_local: "", fcfs: false, reference: "", notes: "", locked: "none" };
}

export function canAddStop(m: LoadFormModel): boolean {
  return !m.closed && m.stops.length < MAX_STOPS;
}

/** A new row of `type` after the last. */
export function addStop(m: LoadFormModel, type: StopType): LoadFormModel {
  if (!canAddStop(m)) return m;
  return { ...m, stops: [...m.stops, emptyStop(`n${m.nextKey}`, type)], nextKey: m.nextKey + 1 };
}

/** A row moves one place up (-1) or down (1) among the rows that are not fixed. */
export function canMoveStop(m: LoadFormModel, index: number, delta: -1 | 1): boolean {
  const row = m.stops[index];
  const other = m.stops[index + delta];
  return row !== undefined && other !== undefined && row.locked === "none" && other.locked === "none";
}

export function moveStop(m: LoadFormModel, index: number, delta: -1 | 1, o: LoadFormOptions): LoadFormModel {
  if (!canMoveStop(m, index, delta)) return m;
  const stops = [...m.stops];
  [stops[index], stops[index + delta]] = [stops[index + delta], stops[index]];
  return withStops(m, stops, o);
}

export function canRemoveStop(m: LoadFormModel, index: number): boolean {
  return m.stops[index]?.locked === "none";
}

export function removeStop(m: LoadFormModel, index: number, o: LoadFormOptions): LoadFormModel {
  if (!canRemoveStop(m, index)) return m;
  return withStops(m, m.stops.filter((_, i) => i !== index), o);
}

export function setStopType(m: LoadFormModel, index: number, type: StopType, o: LoadFormOptions): LoadFormModel {
  const row = m.stops[index];
  if (row === undefined || row.locked !== "none" || row.stop_type === type) return m;
  return withStops(m, m.stops.map((s, i) => (i === index ? { ...s, stop_type: type } : s)), o);
}

/** A new place for a row (not for a reached one); the typed local times stay as typed. */
export function setStopPlace(m: LoadFormModel, index: number, place: PlaceOption | null, o: LoadFormOptions): LoadFormModel {
  const row = m.stops[index];
  if (row === undefined || row.locked === "place") return m;
  return withStops(m, m.stops.map((s, i) => (i === index ? { ...s, place } : s)), o);
}

/** An appointment or FCFS opening hours; the typed times stay. */
export function setStopFcfs(m: LoadFormModel, index: number, fcfs: boolean): LoadFormModel {
  if (m.stops[index] === undefined) return m;
  return { ...m, stops: m.stops.map((s, i) => (i === index ? { ...s, fcfs } : s)) };
}

export function setStopText(m: LoadFormModel, index: number, field: TextField, value: string): LoadFormModel {
  if (m.stops[index] === undefined) return m;
  return { ...m, stops: m.stops.map((s, i) => (i === index ? { ...s, [field]: value } : s)) };
}

// ── Crew ───────────────────────────────────────────────────────────────────

/** A truck (as withDriver fills it, or by hand with equipmentTouched set first); re-estimates untouched empty miles. */
export function withTruck(m: LoadFormModel, truckId: string, o: LoadFormOptions): LoadFormModel {
  return routeChanged(m, { ...m, truck_id: truckId }, o);
}

/**
 * A driver; unless the units were changed by hand, the truck and trailer
 * become the driver's open assignments (none for no driver: booked again).
 */
export function withDriver(m: LoadFormModel, driverId: string, o: LoadFormOptions): LoadFormModel {
  if (driverId === "") return withTruck({ ...m, driver_id: "", co_driver_id: "", ...(m.equipmentTouched ? {} : { trailer_id: "" }) }, m.equipmentTouched ? m.truck_id : "", o);
  if (m.equipmentTouched) return withTruck({ ...m, driver_id: driverId, co_driver_id: m.co_driver_id === driverId ? "" : m.co_driver_id }, m.truck_id, o);
  const d = o.drivers.find((x) => x.id === driverId);
  const truckId = d?.truck_id ?? "";
  // 0042: the co-driver comes with the truck like the units do: the other seat of a team truck the driver sits in.
  const crew = crewFromTruck({ driverId, coDriverId: null }, seatsOf(o, truckId));
  return withTruck({ ...m, driver_id: driverId, co_driver_id: crew.coDriverId ?? "", trailer_id: d?.trailer_id ?? "" }, truckId, o);
}

/**
 * 0042: a truck chosen by hand; an empty driver and co-driver become the truck's seats.
 * 0055: the trailer follows the truck: an empty trailer, or the one hooked to the truck chosen before,
 * becomes the new truck's hooked trailer (none without a hook); a trailer picked by hand stays.
 */
export function withTruckByHand(m: LoadFormModel, truckId: string, o: LoadFormOptions): LoadFormModel {
  const crew = crewFromTruck({ driverId: m.driver_id || null, coDriverId: m.co_driver_id || null }, seatsOf(o, truckId));
  const driverId = crew.driverId ?? "";
  const coDriverId = crew.coDriverId === driverId ? "" : (crew.coDriverId ?? "");
  const followsTruck = m.trailer_id === "" || m.trailer_id === hookedTrailerOf(o, m.truck_id);
  const trailerId = followsTruck ? hookedTrailerOf(o, truckId) : m.trailer_id;
  return withTruck({ ...m, equipmentTouched: true, driver_id: driverId, co_driver_id: driverId === "" ? "" : coDriverId, trailer_id: trailerId }, truckId, o);
}

/** 0055: the trailer on a truck's open hook; "" without one, for no truck, or in options written before 0055. */
function hookedTrailerOf(o: LoadFormOptions, truckId: string): string {
  const t = truckId === "" ? undefined : o.trucks.find((x) => x.id === truckId);
  return t?.trailer_id ?? "";
}

/** 0042: a co-driver chosen by hand (a hand change, like a unit's); the driver cannot be their own co-driver. */
export function withCoDriver(m: LoadFormModel, coDriverId: string): LoadFormModel {
  return { ...m, equipmentTouched: true, co_driver_id: coDriverId === m.driver_id ? "" : coDriverId };
}

function seatsOf(o: LoadFormOptions, truckId: string): { primary_driver_id: string | null; co_driver_id: string | null } {
  const t = truckId === "" ? undefined : o.trucks.find((x) => x.id === truckId);
  return { primary_driver_id: t?.primary_driver_id ?? null, co_driver_id: t?.co_driver_id ?? null };
}

// ── Charges ────────────────────────────────────────────────────────────────

export function canAddCharge(m: LoadFormModel): boolean {
  return m.charges.length < MAX_CHARGES;
}

export function addCharge(m: LoadFormModel, kind: ChargeKind = "linehaul"): LoadFormModel {
  if (!canAddCharge(m)) return m;
  return { ...m, charges: [...m.charges, { key: `n${m.nextKey}`, id: null, kind, amount: "", description: "" }], nextKey: m.nextKey + 1 };
}

export function removeCharge(m: LoadFormModel, index: number): LoadFormModel {
  return { ...m, charges: m.charges.filter((_, i) => i !== index) };
}

export function setCharge(m: LoadFormModel, index: number, patch: Partial<Pick<ChargeRow, "kind" | "amount" | "description">>): LoadFormModel {
  return { ...m, charges: m.charges.map((c, i) => (i === index ? { ...c, ...patch } : c)) };
}

/**
 * Each row's amount in cents as the server reads it (parseDollarsToCents and
 * the server's range, at most MAX_CHARGE_CENTS; null when it does not parse,
 * is out of range or is empty), why a typed amount is refused (`errors`, the
 * server's codes: "invalid_money", "out_of_range"; null for a good or empty
 * one), and the total of the good rows only (null when that sum is not
 * exact). QA ops, OPS-3: the total counted what the server refuses.
 */
export function chargeAmounts(m: LoadFormModel): { rows: (number | null)[]; errors: (string | null)[]; totalCents: number | null } {
  const errors: (string | null)[] = [];
  const rows = m.charges.map((c) => {
    if (c.amount.trim() === "") {
      errors.push(null);
      return null;
    }
    const cents = parseDollarsToCents(c.amount);
    if (cents === null) errors.push("invalid_money");
    else if (cents > MAX_CHARGE_CENTS) errors.push("out_of_range");
    else errors.push(null);
    return cents === null || cents > MAX_CHARGE_CENTS ? null : cents;
  });
  try {
    return { rows, errors, totalCents: chargesTotalCents(rows.filter((x): x is number => x !== null).map((amount_cents) => ({ amount_cents }))) };
  } catch {
    return { rows, errors, totalCents: null };
  }
}

// ── Choices ────────────────────────────────────────────────────────────────

/**
 * The crew pickers' options: the room's active drivers and units, plus the
 * load's current driver or unit when it is no longer offered (terminated or
 * archived), labelled so; that is the only such option.
 */
export function crewChoices(o: LoadFormOptions, detail: LoadDetail | null): { drivers: ComboOption[]; coDrivers: ComboOption[]; trucks: ComboOption[]; trailers: ComboOption[] } {
  const l = detail?.load;
  // A driver or unit that is not active is marked and comes after the active ones (pickers.ts); one the
  // server would refuse is not choosable, except the load's own (an unchanged crew is never judged).
  const drivers = activeFirst(o.drivers).map((d) => driverOption(d, l?.driver_id));
  const trucks = activeFirst(o.trucks).map((t) => unitOption(t, l?.truck_id, "truck"));
  const trailers = activeFirst(o.trailers).map((t) => unitOption(t, l?.trailer_id, "trailer"));
  if (l?.driver_id && !drivers.some((d) => d.value === l.driver_id)) {
    const why = l.driver_status === "terminated" ? "terminated" : "archived";
    drivers.push({ value: l.driver_id, label: `${l.driver_name ?? "Driver"} · ${why}`, detail: l.driver_number ?? undefined, tone: "bad" });
  }
  const coDrivers = activeFirst(o.drivers).map((d) => driverOption(d, l?.co_driver_id));
  if (l?.co_driver_id && !coDrivers.some((d) => d.value === l.co_driver_id)) {
    coDrivers.push({ value: l.co_driver_id, label: `${l.co_driver_name ?? "Driver"} · inactive`, tone: "bad" });
  }
  if (l?.truck_id && !trucks.some((t) => t.value === l.truck_id)) trucks.push({ value: l.truck_id, label: `${l.truck_unit ?? "Truck"} · archived`, tone: "bad" });
  if (l?.trailer_id && !trailers.some((t) => t.value === l.trailer_id)) trailers.push({ value: l.trailer_id, label: `${l.trailer_unit ?? "Trailer"} · archived`, tone: "bad" });
  return { drivers, coDrivers, trucks, trailers };
}

/** What a dispatcher or sales rep without the loads right says when the load still names them (decision 13). */
export const NO_LOADS_ACCESS = "No longer has access to loads";

/**
 * Members for a dispatcher or sales rep picker (decision 13): the active
 * members who may view loads (load_form_options' loads_access; absent reads as
 * yes), plus `current` when the load names someone else — an active member
 * without the loads right is listed by name with "No longer has access to
 * loads" (`blocked`: it stays only as the unchanged value), a former member as
 * "· inactive". check_load_references refuses a newly named one the same way.
 */
export function memberChoices(o: LoadFormOptions, current: { id: string; name: string | null } | null): ComboOption[] {
  const list: ComboOption[] = o.members.filter((x) => x.loads_access !== false).map((x) => ({ value: x.id, label: x.name }));
  if (current && !list.some((x) => x.value === current.id)) {
    const member = o.members.find((x) => x.id === current.id);
    list.push(member ? { value: current.id, label: member.name, tone: "warn", blocked: NO_LOADS_ACCESS } : { value: current.id, label: inactiveMemberLabel(current.name) });
  }
  return list;
}

// ── Errors ─────────────────────────────────────────────────────────────────

const LOAD_KEYS = new Set([
  "customer_id", "customer_ref", "load_type", "dispatcher_member_id", "sales_rep_member_id", "driver_id", "co_driver_id", "truck_id", "trailer_id",
  "commodity", "weight_lb", "loaded_mi", "empty_mi", "notes", "stops", "charges",
]);
const STOP_FIELDS = ["stop_type", "place_id", "start_local", "end_local", "reference", "notes"];
const CHARGE_FIELDS = ["kind", "amount", "description"];

/** The error key of a row's field by the row's stable key: `stops@<key>.<field>`. */
export const rowErrorKey = (group: "stops" | "charges", key: string, field: string) => `${group}@${key}.${field}`;

/**
 * A refused save's field errors with every row key (`stops.<n>.<field>`,
 * posted index n) turned into the row's stable key, from the rows as they were
 * posted (`keys`, in posted order). From then on an error belongs to its row:
 * it moves with it and goes when the row is removed. A row index that was not
 * posted keeps its key (shown in the form's error list).
 */
export function keyRowErrors(fieldErrors: Record<string, string>, keys: { stops: readonly string[]; charges: readonly string[] }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, code] of Object.entries(fieldErrors)) {
    const r = /^(stops|charges)\.(\d+)\.(\w+)$/.exec(k);
    const key = r ? (r[1] === "stops" ? keys.stops : keys.charges)[Number(r[2])] : undefined;
    out[r && key !== undefined ? rowErrorKey(r[1] as "stops" | "charges", key, r[3]) : k] = code;
  }
  return out;
}

/**
 * Field errors the form has no place for, for the form's error list: an
 * unknown key, a row field without a control (`stops.<i>.id`, shown under the
 * row's current number), a row index that was not posted. Errors of a row
 * that has been removed since are gone.
 */
export function unplacedErrors(fieldErrors: Record<string, string> | undefined, m: LoadFormModel): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, code] of Object.entries(fieldErrors ?? {})) {
    if (LOAD_KEYS.has(k)) continue;
    const keyed = /^(stops|charges)@(.+)\.(\w+)$/.exec(k);
    if (keyed) {
      const stops = keyed[1] === "stops";
      const i = stops ? m.stops.findIndex((s) => s.key === keyed[2]) : m.charges.findIndex((c) => c.key === keyed[2]);
      if (i === -1) continue; // the row was removed: its errors went with it
      if ((stops ? STOP_FIELDS : CHARGE_FIELDS).includes(keyed[3])) continue;
      out[`${keyed[1]}.${i}.${keyed[3]}`] = code;
      continue;
    }
    const r = /^(stops|charges)\.(\d+)\.(\w+)$/.exec(k);
    if (r) {
      const n = Number(r[2]);
      const shown = r[1] === "stops" ? n < m.stops.length && STOP_FIELDS.includes(r[3]) : n < m.charges.length && CHARGE_FIELDS.includes(r[3]);
      if (shown) continue;
    }
    out[k] = code;
  }
  return out;
}

// ── Initial state ──────────────────────────────────────────────────────────

/** Each stop's lock on the stored load, by stop id. */
function locksOf(detail: LoadDetail): Map<string, StopLock> {
  const n = lockedStopCount({ ...detail.load, stops: detail.stops });
  return new Map(detail.stops.map((s, i) => [s.id, i >= n ? "none" : s.arrived_at !== null ? "place" : "type"]));
}

/** A place as the stop view carries it (no ZIP there). */
function viewPlace(s: LoadDetail["stops"][number]): PlaceOption {
  return { id: s.place_id, name: s.place_name, city: s.place_city, state: s.place_state, zip: null, timezone: s.place_timezone, lat: s.place_lat, lng: s.place_lng, is_banned: s.place_is_banned };
}

const localOf = (iso: string | null, tz: string) => (iso === null ? "" : utcToZonedLocal(iso, tz));
const flag = (v: string | undefined) => v === "1" || v === "true" || v === "on";

/**
 * The form's state: a new load (one pickup, one delivery, one linehaul row),
 * the stored `detail`, or — after a failed save — the posted `values`, which
 * win over `detail` field by field (rows as a whole). `places` are the places
 * the posted ids name (getPlacesById); `customers` the names of posted
 * customer ids other than the detail's (an id without a known name gives no
 * customer rather than an invented label). The client island builds the same
 * model in memory and keeps it across a failed save; this is the rebuild for a
 * server render.
 */
export function initialLoadFormModel(
  o: LoadFormOptions,
  detail: LoadDetail | null,
  values?: Record<string, string>,
  places?: readonly PlaceOption[],
  customers?: readonly { id: string; name: string }[],
): LoadFormModel {
  const v = values ?? {};
  const has = (k: string) => values !== undefined && Object.hasOwn(values, k);
  const l = detail?.load ?? null;
  const placeById = new Map<string, PlaceOption>();
  for (const s of detail?.stops ?? []) placeById.set(s.place_id, viewPlace(s));
  for (const p of places ?? []) placeById.set(p.id, p);
  const locks = detail ? locksOf(detail) : new Map<string, StopLock>();
  let nextKey = 0;
  const key = (id: string | null) => id ?? `n${nextKey++}`;

  // Customer: an id and the name the form already knows for it.
  let customer: LoadFormModel["customer"] = l ? { id: l.customer_id, name: l.customer_name } : null;
  if (has("customer_id")) {
    const id = v.customer_id.trim();
    const name = l && l.customer_id === id ? l.customer_name : customers?.find((c) => c.id === id)?.name;
    customer = id !== "" && name !== undefined ? { id, name } : null;
  }

  // Stops: posted rows, else stored ones, else a new pickup and delivery.
  let stops: StopRow[];
  const postedStops = values ? rowIndexes(values, "stops") : [];
  if (postedStops.length > 0) {
    stops = postedStops.map((n) => {
      const k = `stops.${n}`;
      const id = (v[`${k}.id`] ?? "").trim() || null;
      const placeId = (v[`${k}.place_id`] ?? "").trim();
      return {
        key: key(id),
        id,
        stop_type: v[`${k}.stop_type`] === "delivery" ? "delivery" : "pickup",
        place: placeId === "" ? null : (placeById.get(placeId) ?? null),
        start_local: v[`${k}.start_local`] ?? "",
        end_local: v[`${k}.end_local`] ?? "",
        fcfs: v[`${k}.fcfs`] === "1",
        reference: v[`${k}.reference`] ?? "",
        notes: v[`${k}.notes`] ?? "",
        locked: (id !== null ? locks.get(id) : undefined) ?? "none",
      };
    });
  } else if (detail) {
    stops = detail.stops.map((s) => {
      const p = placeById.get(s.place_id) ?? viewPlace(s);
      return {
        key: s.id,
        id: s.id,
        stop_type: s.stop_type,
        place: p,
        start_local: localOf(s.appointment_start, p.timezone),
        end_local: localOf(s.appointment_end, p.timezone),
        fcfs: s.fcfs === true,
        reference: s.reference ?? "",
        notes: s.notes ?? "",
        locked: locks.get(s.id) ?? "none",
      };
    });
  } else {
    stops = [emptyStop(key(null), "pickup"), emptyStop(key(null), "delivery")];
  }

  // Charges: posted rows, else stored ones, else one linehaul row.
  let charges: ChargeRow[];
  const postedCharges = values ? rowIndexes(values, "charges") : [];
  if (postedCharges.length > 0) {
    charges = postedCharges.map((n) => {
      const k = `charges.${n}`;
      const id = (v[`${k}.id`] ?? "").trim() || null;
      const kind = v[`${k}.kind`] ?? "";
      return { key: key(id), id, kind: (CHARGE_VALUES.includes(kind) ? kind : "linehaul") as ChargeKind, amount: v[`${k}.amount`] ?? "", description: v[`${k}.description`] ?? "" };
    });
  } else if (detail) {
    charges = detail.charges.map((c) => ({ key: c.id, id: c.id, kind: c.kind, amount: centsText(c.amount_cents), description: c.description ?? "" }));
  } else {
    charges = [{ key: key(null), id: null, kind: "linehaul", amount: "", description: "" }];
  }

  const text = (k: "driver_id" | "co_driver_id" | "truck_id" | "trailer_id", stored: string | null | undefined) => (has(k) ? v[k].trim() : (stored ?? ""));
  const miles = (k: "loaded_mi" | "empty_mi", stored: number | null | undefined) => (has(k) ? v[k] : stored === null || stored === undefined ? "" : String(stored));
  let m: LoadFormModel = {
    customer,
    driver_id: text("driver_id", l?.driver_id),
    co_driver_id: text("co_driver_id", l?.co_driver_id),
    truck_id: text("truck_id", l?.truck_id),
    trailer_id: text("trailer_id", l?.trailer_id),
    equipmentTouched: flag(v.equipment_touched),
    stops,
    charges,
    loaded_mi: miles("loaded_mi", l?.loaded_mi),
    empty_mi: miles("empty_mi", l?.empty_mi),
    loadedTouched: false,
    emptyTouched: false,
    loadedHint: null,
    emptyHint: null,
    est: null,
    estState: "idle",
    closed: l?.status === "delivered" || l?.status === "cancelled",
    nextKey,
  };

  // Typed or estimated: the posted flag, else (posted miles without one) untouched, so the server
  // recomputes them, else the stored flag.
  const touched = (k: "loaded_mi" | "empty_mi", value: string, storedEstimated: boolean | undefined) => {
    if (has(`${k}_touched`)) return flag(v[`${k}_touched`]);
    if (has(k)) return false;
    return value !== "" && storedEstimated === false;
  };
  m = { ...m, loadedTouched: touched("loaded_mi", m.loaded_mi, l?.loaded_mi_estimated), emptyTouched: touched("empty_mi", m.empty_mi, l?.empty_mi_estimated) };
  // Stored or posted miles, an empty value included, are kept as they are: the server is asked
  // only once a stop, the stop list or the truck changes (a truck's last drop can be this very load).
  return withHints(m, o);
}
