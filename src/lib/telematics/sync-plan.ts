// Pure planning for one room's sync: provider values in, rows the upsert
// functions accept out. One bad row aborts a whole upsert call (22023), so
// every value is checked here and an odd one is clamped, nulled or its row
// dropped (and counted) before anything is sent:
//
//   positions (truck_positions)
//     unmatched vehicle                          → row dropped, rejected.unmatched
//     lat/lng not finite, out of range, or 0,0   → row dropped, rejected.invalid
//     locatedAt unreadable, zoneless or before 2000 → row dropped, rejected.invalid
//     locatedAt > now + 4 min                    → row dropped, rejected.future
//     vehicle id longer than 64 or unprintable   → row dropped, rejected.invalid
//     lat/lng                                    → rounded to 6 decimals (the column's scale)
//     heading                                    → rounded and wrapped into 0..359; not finite → null
//     speed                                      → rounded to 0.1; outside 0..150 or not finite → null
//     odometer                                   → rounded to 0.1; negative, > 999 999 999 or not finite → null
//     label                                      → control characters, line and paragraph separators → space,
//                                                  other format characters (\p{Cf}) removed, lone surrogates → U+FFFD,
//                                                  trimmed, cut to 200 characters; blank → null
//     several fixes of one truck                 → the latest locatedAt (ties: the later one)
//   trailer positions (trailer_positions, upsert_trailer_positions): the rules of positions, minus odometer
//
//   camera stills (truck_camera_stills, upsert_truck_camera_stills)
//     unmatched vehicle                          → row dropped, rejected.unmatched
//     takenAt unreadable, zoneless or before 2000 → row dropped, rejected.invalid; > now + 4 min → rejected.future
//     link neither https:// (printable ASCII, no spaces or control characters) nor exactly sim:camera-still, or longer than 4096 → rejected.invalid
//     urlExpiresAt unreadable, or not after takenAt, or more than 31 days ahead → rejected.invalid
//     urlExpiresAt <= now (the link is dead)     → row dropped, rejected.expired
//     vehicle id longer than 64 or unprintable   → row dropped, rejected.invalid
//     several stills of one truck                → the latest takenAt (ties: the later one)
//
//   clocks (driver_hos)
//     no driver (by id, or vehicle → truck → its driver) → dropped, unmatched
//     two clocks on one driver                   → one naming him and the rest inferred from a
//                                                  vehicle: the one naming him stays, the inferred
//                                                  ones are dropped; otherwise all dropped (ambiguous)
//     capturedAt unreadable, zoneless or before 2000 → dropped, invalid; > now + 4 min → dropped, future
//     duty status outside the list               → "unknown"
//     minutes                                    → floored; negative → 0; > 20 160 or not finite → null
//
//   vitals (truck_positions: fuel and engine, upsert_truck_vitals)
//     unmatched vehicle                          → row dropped, rejected.unmatched
//     fuel not finite or outside 0..100          → fuel part dropped, rejected.invalid; else rounded to a whole percent
//     a part's time unreadable, zoneless or before 2000 → that part dropped, rejected.invalid
//     a part's time > now + 4 min                → that part dropped, rejected.future
//     vehicle id longer than 64 or unprintable   → row dropped, rejected.invalid
//     several entries of one truck               → the latest of each part (ties: the later entry)
//     no part left                               → row dropped (its parts are already counted)
//
// Timestamps leave as `toISOString()`: a `T`, a `Z` and 3 fractional digits.

import { errorMessage } from "@/lib/errors/messages";
import type { TruckMatch } from "./match";
import type { TrailerMatch } from "./trailer-match";
import { FUTURE_TOLERANCE_MS, normalizeHeading } from "./units";
import { SIM_STILL_URL } from "./types";
import type { DutyStatus, EngineState, TelematicsCameraStill, TelematicsErrorCode, TelematicsHosClock, TelematicsPosition, TelematicsTrailerPosition, TelematicsVitals } from "./types";
import type { TrailerPositionInput, TruckCameraStillInput, TruckVitalsInput } from "@/types/database";

/** A fix further ahead of now than this is a clock fault: 4 minutes, shared with the driver (the database refuses 5). */
export { FUTURE_TOLERANCE_MS };
/** The database refuses instants before this. */
const EARLIEST_MS = Date.UTC(2000, 0, 1);
const MAX_SPEED_MPH = 150;
const MAX_ODOMETER_MI = 999_999_999;
const MAX_MINUTES = 20_160;
const MAX_LABEL = 200;
const MAX_EXTERNAL_ID = 64;

const DUTY_STATUSES: ReadonlySet<DutyStatus> = new Set<DutyStatus>([
  "off_duty",
  "sleeper_berth",
  "driving",
  "on_duty",
  "yard_move",
  "personal_conveyance",
  "unknown",
]);

/** One element of upsert_truck_positions' p_rows. */
export interface PositionRow {
  truck_id: string;
  lat: number;
  lng: number;
  heading_deg: number | null;
  speed_mph: number | null;
  odometer_mi: number | null;
  located_at: string;
  location_label: string | null;
  external_vehicle_id: string;
}

/** One element of upsert_driver_hos' p_rows. */
export interface ClockRow {
  driver_id: string;
  duty_status: DutyStatus;
  drive_remaining_min: number | null;
  shift_remaining_min: number | null;
  cycle_remaining_min: number | null;
  captured_at: string;
}

export interface PositionRejects {
  future: number;
  invalid: number;
  unmatched: number;
}

/** The counts of trailer fixes dropped; same reasons as for trucks. */
export type TrailerPositionRejects = PositionRejects;

export interface StillRejects {
  future: number;
  invalid: number;
  unmatched: number;
  /** The link had already expired. */
  expired: number;
}

export interface ClockRejects {
  future: number;
  invalid: number;
  unmatched: number;
  ambiguous: number;
}

const ENGINE_STATES: ReadonlySet<EngineState> = new Set<EngineState>(["off", "on", "idle"]);

/** The counts of vitals dropped; a part is counted, not its row. */
export interface VitalRejects {
  future: number;
  invalid: number;
  unmatched: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** An ISO date and time that names its zone, Z or an offset (a zoneless time would be read in the server's zone). */
const ZONED = /^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}(?::?\d{2})?)$/i;

/** Epoch ms of an ISO instant with a zone, or null when unreadable, zoneless or before 2000. */
function instant(v: unknown): number | null {
  if (typeof v !== "string" || !ZONED.test(v.trim())) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t >= EARLIEST_MS ? t : null;
}

// Control characters (jsonb refuses \u0000).
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Text Postgres jsonb stores: no NUL or other control characters, no lone surrogates. */
function storable(s: string): string {
  return s.replace(CONTROL, " ").replace(LONE_SURROGATE, "�");
}

/** Line and paragraph separators read as a space; other format characters (bidi overrides, zero widths) go. */
const SEPARATORS = /[\p{Zl}\p{Zp}]/gu;
const FORMAT = /\p{Cf}/gu;

function label(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = storable(v).replace(SEPARATORS, " ").replace(FORMAT, "").trim();
  if (s === "") return null;
  const chars = Array.from(s);
  return chars.length > MAX_LABEL ? chars.slice(0, MAX_LABEL).join("").trimEnd() : s;
}

function externalId(v: string): string | null {
  return v.length >= 1 && v.length <= MAX_EXTERNAL_ID && storable(v) === v ? v : null;
}

function speed(v: unknown): number | null {
  if (!finite(v)) return null;
  const r = round(v, 1);
  return r >= 0 && r <= MAX_SPEED_MPH ? r : null;
}

function odometer(v: unknown): number | null {
  if (!finite(v)) return null;
  const r = round(v, 1);
  return r >= 0 && r <= MAX_ODOMETER_MI ? r : null;
}

function minutes(v: unknown): number | null {
  if (!finite(v)) return null;
  const m = Math.max(0, Math.floor(v));
  return m <= MAX_MINUTES ? m : null;
}

export function positionRows(
  positions: readonly TelematicsPosition[],
  matched: readonly TruckMatch[],
  now: Date,
): { rows: PositionRow[]; rejected: PositionRejects } {
  const truckOf = new Map(matched.map((m) => [m.externalId, m.truckId]));
  const rejected: PositionRejects = { future: 0, invalid: 0, unmatched: 0 };
  const latest = new Map<string, { at: number; row: PositionRow }>();
  const limit = now.getTime() + FUTURE_TOLERANCE_MS;

  for (const p of positions) {
    const truckId = truckOf.get(p.externalId);
    if (truckId === undefined) {
      rejected.unmatched++;
      continue;
    }
    const at = instant(p.locatedAt);
    const vehicle = externalId(p.externalId);
    const { lat, lng } = p;
    if (
      at === null ||
      vehicle === null ||
      !finite(lat) ||
      !finite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      (lat === 0 && lng === 0)
    ) {
      rejected.invalid++;
      continue;
    }
    if (!(at <= limit)) {
      rejected.future++;
      continue;
    }
    const row: PositionRow = {
      truck_id: truckId,
      lat: round(lat, 6),
      lng: round(lng, 6),
      heading_deg: normalizeHeading(p.headingDeg),
      speed_mph: speed(p.speedMph),
      odometer_mi: odometer(p.odometerMi),
      located_at: new Date(at).toISOString(),
      location_label: label(p.label),
      external_vehicle_id: vehicle,
    };
    const prev = latest.get(truckId);
    if (!prev || at >= prev.at) latest.set(truckId, { at, row });
  }
  return { rows: [...latest.values()].map((v) => v.row), rejected };
}

/** Trailer fixes to rows of upsert_trailer_positions; the rules of positionRows (several fixes of one trailer: the latest, ties the later one). */
export function trailerPositionRows(
  read: readonly TelematicsTrailerPosition[],
  matched: readonly TrailerMatch[],
  now: Date,
): { rows: TrailerPositionInput[]; rejected: TrailerPositionRejects } {
  const trailerOf = new Map(matched.map((m) => [m.externalId, m.trailerId]));
  const rejected: TrailerPositionRejects = { future: 0, invalid: 0, unmatched: 0 };
  const latest = new Map<string, { at: number; row: TrailerPositionInput }>();
  const limit = now.getTime() + FUTURE_TOLERANCE_MS;

  for (const p of read) {
    const trailerId = trailerOf.get(p.externalId);
    if (trailerId === undefined) {
      rejected.unmatched++;
      continue;
    }
    const at = instant(p.locatedAt);
    const external = externalId(p.externalId);
    const { lat, lng } = p;
    if (
      at === null ||
      external === null ||
      !finite(lat) ||
      !finite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      (lat === 0 && lng === 0)
    ) {
      rejected.invalid++;
      continue;
    }
    if (!(at <= limit)) {
      rejected.future++;
      continue;
    }
    const row: TrailerPositionInput = {
      trailer_id: trailerId,
      lat: round(lat, 6),
      lng: round(lng, 6),
      heading_deg: normalizeHeading(p.headingDeg),
      speed_mph: speed(p.speedMph),
      located_at: new Date(at).toISOString(),
      location_label: label(p.label),
      external_trailer_id: external,
    };
    const prev = latest.get(trailerId);
    if (!prev || at >= prev.at) latest.set(trailerId, { at, row });
  }
  return { rows: [...latest.values()].map((v) => v.row), rejected };
}

/** The stored link is https or the simulator's marker (SIM_STILL_URL); the database refuses anything else (and a link over 4096 characters). */
const MAX_STILL_LINK = 4096;
const STILL_LINK = /^https:\/\/[\x21-\x7e]+$/;
const MAX_STILL_AHEAD_MS = 31 * 86_400_000;

/**
 * Camera stills to rows of upsert_truck_camera_stills. Several stills of one
 * truck: the latest takenAt stays (ties: the later one). A dead link, a
 * future time and a link of another shape never reach the database.
 */
export function stillRows(
  read: readonly TelematicsCameraStill[],
  matched: readonly TruckMatch[],
  now: Date,
): { rows: TruckCameraStillInput[]; rejected: StillRejects } {
  const truckOf = new Map(matched.map((m) => [m.externalId, m.truckId]));
  const rejected: StillRejects = { future: 0, invalid: 0, unmatched: 0, expired: 0 };
  const latest = new Map<string, { at: number; row: TruckCameraStillInput }>();
  const nowMs = now.getTime();
  const limit = nowMs + FUTURE_TOLERANCE_MS;

  for (const s of read) {
    const truckId = truckOf.get(s.externalId);
    if (truckId === undefined) {
      rejected.unmatched++;
      continue;
    }
    const at = instant(s.takenAt);
    const expires = instant(s.urlExpiresAt);
    const external = externalId(s.externalId);
    const linkOk = typeof s.url === "string" && s.url.length <= MAX_STILL_LINK && (s.url === SIM_STILL_URL || STILL_LINK.test(s.url));
    if (
      at === null ||
      expires === null ||
      external === null ||
      !linkOk ||
      (s.kind !== "trip_start" && s.kind !== "trip_end" && s.kind !== "requested") ||
      expires <= at ||
      expires > nowMs + MAX_STILL_AHEAD_MS
    ) {
      rejected.invalid++;
      continue;
    }
    if (!(at <= limit)) {
      rejected.future++;
      continue;
    }
    if (expires <= nowMs) {
      rejected.expired++;
      continue;
    }
    const row: TruckCameraStillInput = {
      truck_id: truckId,
      external_vehicle_id: external,
      kind: s.kind,
      taken_at: new Date(at).toISOString(),
      url: s.url,
      url_expires_at: new Date(expires).toISOString(),
    };
    const prev = latest.get(truckId);
    if (!prev || at >= prev.at) latest.set(truckId, { at, row });
  }
  return { rows: [...latest.values()].map((v) => v.row), rejected };
}

/**
 * Fuel and engine readings to rows of upsert_truck_vitals. Each part is judged
 * alone (a bad fuel value does not cost the engine part); of several entries
 * for one truck the latest of each part stays.
 */
export function vitalRows(
  vitals: readonly TelematicsVitals[],
  matched: readonly TruckMatch[],
  now: Date,
): { rows: TruckVitalsInput[]; rejected: VitalRejects } {
  const truckOf = new Map(matched.map((m) => [m.externalId, m.truckId]));
  const rejected: VitalRejects = { future: 0, invalid: 0, unmatched: 0 };
  const limit = now.getTime() + FUTURE_TOLERANCE_MS;
  type Parts = { fuel: { at: number; percent: number } | null; engine: { at: number; state: EngineState } | null };
  const byTruck = new Map<string, Parts>();

  /** The part's time when it may be written, else null with the reason counted. */
  const timeOk = (v: unknown): number | null => {
    const at = instant(v);
    if (at === null) {
      rejected.invalid++;
      return null;
    }
    if (!(at <= limit)) {
      rejected.future++;
      return null;
    }
    return at;
  };

  for (const v of vitals) {
    const truckId = truckOf.get(v.externalId);
    if (truckId === undefined) {
      rejected.unmatched++;
      continue;
    }
    if (externalId(v.externalId) === null) {
      rejected.invalid++;
      continue;
    }
    const parts = byTruck.get(truckId) ?? { fuel: null, engine: null };
    if (v.fuel) {
      const percent = v.fuel.percent;
      if (!finite(percent) || percent < 0 || percent > 100) rejected.invalid++;
      else {
        const at = timeOk(v.fuel.at);
        if (at !== null && (!parts.fuel || at >= parts.fuel.at)) parts.fuel = { at, percent: Math.round(percent) };
      }
    }
    if (v.engine) {
      if (!ENGINE_STATES.has(v.engine.state)) rejected.invalid++;
      else {
        const at = timeOk(v.engine.at);
        if (at !== null && (!parts.engine || at >= parts.engine.at)) parts.engine = { at, state: v.engine.state };
      }
    }
    byTruck.set(truckId, parts);
  }

  const rows: TruckVitalsInput[] = [];
  for (const [truckId, p] of byTruck) {
    if (!p.fuel && !p.engine) continue;
    rows.push({
      truck_id: truckId,
      ...(p.fuel ? { fuel_percent: p.fuel.percent, fuel_at: new Date(p.fuel.at).toISOString() } : {}),
      ...(p.engine ? { engine_state: p.engine.state, engine_at: new Date(p.engine.at).toISOString() } : {}),
    });
  }
  return { rows, rejected };
}

/**
 * Clocks to rows, with what was dropped. A clock lands on the driver whose
 * external_driver_id it carries, else on `truckDriver` of the truck its
 * vehicle is matched to (the caller's guess: the in-transit load's driver,
 * else the open assignment's). Several clocks on one driver: exactly one
 * naming him wins over clocks inferred for him; otherwise none is kept.
 * `drivers` are the room's non-archived drivers.
 */
export function clockRows(
  clocks: readonly TelematicsHosClock[],
  drivers: readonly { id: string; external_driver_id: string | null }[],
  truckDriver: ReadonlyMap<string, string>,
  matched: readonly TruckMatch[],
  now: Date,
): { rows: ClockRow[]; rejected: ClockRejects } {
  const known = new Set(drivers.map((d) => d.id));
  const byExternal = new Map<string, string>();
  for (const d of drivers) {
    const ext = d.external_driver_id?.trim();
    if (ext && !byExternal.has(ext)) byExternal.set(ext, d.id);
  }
  const truckOf = new Map(matched.map((m) => [m.externalId, m.truckId]));
  const rejected: ClockRejects = { future: 0, invalid: 0, unmatched: 0, ambiguous: 0 };
  const limit = now.getTime() + FUTURE_TOLERANCE_MS;

  const byDriver = new Map<string, { row: ClockRow; named: boolean }[]>();
  for (const c of clocks) {
    let driverId = byExternal.get(c.externalDriverId);
    const named = driverId !== undefined;
    if (driverId === undefined && c.externalVehicleId !== null) {
      const truckId = truckOf.get(c.externalVehicleId);
      const assigned = truckId === undefined ? undefined : truckDriver.get(truckId);
      if (assigned !== undefined && known.has(assigned)) driverId = assigned;
    }
    if (driverId === undefined) {
      rejected.unmatched++;
      continue;
    }
    const at = instant(c.capturedAt);
    if (at === null) {
      rejected.invalid++;
      continue;
    }
    if (!(at <= limit)) {
      rejected.future++;
      continue;
    }
    const row: ClockRow = {
      driver_id: driverId,
      duty_status: DUTY_STATUSES.has(c.dutyStatus) ? c.dutyStatus : "unknown",
      drive_remaining_min: minutes(c.driveRemainingMin),
      shift_remaining_min: minutes(c.shiftRemainingMin),
      cycle_remaining_min: minutes(c.cycleRemainingMin),
      captured_at: new Date(at).toISOString(),
    };
    const list = byDriver.get(driverId);
    if (list) list.push({ row, named });
    else byDriver.set(driverId, [{ row, named }]);
  }

  const rows: ClockRow[] = [];
  for (const list of byDriver.values()) {
    const named = list.filter((x) => x.named);
    if (list.length === 1) rows.push(list[0].row);
    else if (named.length === 1) {
      // The clock naming him is his; the ones inferred from a vehicle were a wrong guess.
      rows.push(named[0].row);
      rejected.ambiguous += list.length - 1;
    } else rejected.ambiguous += list.length;
  }
  return { rows, rejected };
}

/** clockRows without the counts; `now` bounds capturedAt (default: the current time). */
export function matchClocks(
  clocks: readonly TelematicsHosClock[],
  drivers: readonly { id: string; external_driver_id: string | null }[],
  truckDriver: ReadonlyMap<string, string>,
  matched: readonly TruckMatch[],
  now: Date = new Date(),
): ClockRow[] {
  return clockRows(clocks, drivers, truckDriver, matched, now).rows;
}

/**
 * The sweep's room order (port of KEPwise rotateTargets): sorted, then shifted
 * by the minute, so a room late in the list is first once every N minutes and
 * a sweep that runs out of time never starves the same rooms.
 */
export function rotateRooms(ids: readonly string[], now: Date): string[] {
  if (ids.length < 2) return [...ids];
  const sorted = [...ids].sort();
  const shift = Math.floor(now.getTime() / 60_000) % sorted.length;
  return [...sorted.slice(shift), ...sorted.slice(0, shift)];
}

/** The text stored as last_error: our own sentence for the code, never a provider's words. */
export function syncErrorText(code: TelematicsErrorCode): string {
  return errorMessage(`telematics_${code}`);
}
