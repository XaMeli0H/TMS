// Actual miles from the truck's odometer (spec 2026-12-01, decision 359):
// a reading counts only within ODOMETER_WINDOW_MIN of the moment, OBD before
// GPS, never the two mixed in one difference; a difference counts only when
// positive, within the column's range and, when the planned miles are known,
// between ODOMETER_MIN_RATIO and ODOMETER_MAX_RATIO of them. Pure.

export const ODOMETER_WINDOW_MIN = 30;
export const ODOMETER_MIN_RATIO = 0.5;
export const ODOMETER_MAX_RATIO = 3;
/** The late sweep covers loads delivered within this many days. */
export const ACTUAL_SWEEP_DAYS = 7;
/** loads.actual_*_mi check (migration 0044). */
const MAX_ACTUAL_MI = 10_000;

export type OdometerSource = "obd" | "gps";
export interface OdometerReading {
  at: string;
  miles: number;
  source: OdometerSource;
}

/** The nearest reading of `source` within the window, or null. */
function nearest(readings: readonly OdometerReading[], atMs: number, windowMs: number, source: OdometerSource): number | null {
  let best: { d: number; miles: number } | null = null;
  for (const r of readings) {
    if (r.source !== source || !Number.isFinite(r.miles)) continue;
    const t = Date.parse(r.at);
    if (!Number.isFinite(t)) continue;
    const d = Math.abs(t - atMs);
    if (d > windowMs) continue;
    if (!best || d < best.d) best = { d, miles: r.miles };
  }
  return best ? best.miles : null;
}

/** The nearest OBD reading within the window, else the nearest GPS one, else null; `only` keeps one source. */
export function odometerAt(readings: readonly OdometerReading[], at: string, windowMin: number = ODOMETER_WINDOW_MIN, only?: OdometerSource): number | null {
  const atMs = Date.parse(at);
  if (!Number.isFinite(atMs)) return null;
  const w = windowMin * 60_000;
  for (const s of only ? [only] : (["obd", "gps"] as const)) {
    const v = nearest(readings, atMs, w, s);
    if (v !== null) return v;
  }
  return null;
}

/** The odometer at both moments from one source: OBD when it has both, else GPS when it has both, else nulls. */
export function odometerPair(readings: readonly OdometerReading[], start: string | null, end: string | null, windowMin: number = ODOMETER_WINDOW_MIN): [number | null, number | null] {
  if (!start || !end) return [null, null];
  for (const s of ["obd", "gps"] as const) {
    const a = odometerAt(readings, start, windowMin, s);
    const b = odometerAt(readings, end, windowMin, s);
    if (a !== null && b !== null) return [a, b];
  }
  return [null, null];
}

function difference(start: number | null, end: number | null, planned: number | null): number | null {
  if (start === null || end === null) return null;
  const d = Math.round((end - start) * 10) / 10;
  if (!(d > 0) || d > MAX_ACTUAL_MI) return null;
  if (planned !== null && planned > 0 && (d < planned * ODOMETER_MIN_RATIO || d > planned * ODOMETER_MAX_RATIO)) return null;
  return d;
}

/** Actual loaded and empty miles from the odometer at each leg's ends; each null when unknown or implausible. Rounded to 0.1. */
export function actualMiles(i: {
  loadedStart: number | null;
  loadedEnd: number | null;
  emptyStart: number | null;
  emptyEnd: number | null;
  plannedLoaded: number | null;
  plannedEmpty: number | null;
}): { actual_loaded_mi: number | null; actual_empty_mi: number | null } {
  return { actual_loaded_mi: difference(i.loadedStart, i.loadedEnd, i.plannedLoaded), actual_empty_mi: difference(i.emptyStart, i.emptyEnd, i.plannedEmpty) };
}
