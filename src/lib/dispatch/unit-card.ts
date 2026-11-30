// The unit card of the live map (spec 2026-11-29-live-unit-card-design.md,
// phases A and B): what the card says of one truck, its fix, its driver's
// clock, its loads, and its latest fuel level and engine state. Pure: the clock is a parameter; the reads live in
// unit-card-queries.ts.

import { ACTIVE_STATUSES } from "@/lib/loads/model";
import type { DriverHos, EngineState, LiveTruckRow, LoadListRow } from "@/types/database";
import type { UnitVitals } from "./unit-card-queries";
import { relativeAge, type TruckState } from "./truck-view";

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** 0–360° (any finite number, wrapped) as one of eight compass points: 0 → "N", 100 → "E"; null without a heading. */
export function compassPoint(deg: number | null | undefined): string | null {
  if (deg === null || deg === undefined || !Number.isFinite(Number(deg))) return null;
  const d = ((Number(deg) % 360) + 360) % 360;
  return POINTS[Math.round(d / 45) % 8];
}

/** The truck list's words for a state: "Moving", "Stopped", "No signal". */
export const MOTION_TEXT: Record<TruckState, string> = { moving: "Moving", stopped: "Stopped", offline: "No signal" };

/** "54 mph · heading NW", "0 mph", "Heading NW"; null when the fix carries neither. */
export function speedText(speedMph: number | null | undefined, headingDeg: number | null | undefined): string | null {
  const speed = speedMph === null || speedMph === undefined || !Number.isFinite(Number(speedMph)) ? null : `${Math.round(Number(speedMph))} mph`;
  const point = compassPoint(headingDeg);
  const heading = point ? `heading ${point}` : null;
  if (speed && heading) return `${speed} · ${heading}`;
  if (speed) return speed;
  return heading ? `Heading ${point}` : null;
}

const round6 = (n: number) => String(Number(n.toFixed(6)));

/** "41.8781, -87.6298": the coordinates as Copy coordinates puts them on the clipboard (6 decimals at most, as the Google link). */
export function coordinatesText(lat: number, lng: number): string {
  return `${round6(lat)}, ${round6(lng)}`;
}

/** Places' New place form prefilled with the fix and its label (src/lib/places/prefill.ts reads it back). */
export function newPlaceHref(lat: number, lng: number, label: string | null): string {
  const q = new URLSearchParams({ new: "1", lat: round6(lat), lng: round6(lng) });
  const l = label?.trim();
  if (l) q.set("label", l);
  return `/places?${q.toString()}`;
}

/** The driver's clock as the live view carries it (HosTiles' input), or null without a reported clock. */
export function unitHos(t: Pick<LiveTruckRow, "duty_status" | "drive_remaining_min" | "shift_remaining_min" | "cycle_remaining_min" | "hos_captured_at">): Pick<DriverHos, "duty_status" | "drive_remaining_min" | "shift_remaining_min" | "cycle_remaining_min" | "captured_at"> | null {
  if (t.hos_captured_at === null || Number.isNaN(Date.parse(t.hos_captured_at))) return null;
  return {
    duty_status: t.duty_status ?? "unknown",
    drive_remaining_min: t.drive_remaining_min,
    shift_remaining_min: t.shift_remaining_min,
    cycle_remaining_min: t.cycle_remaining_min,
    captured_at: t.hos_captured_at,
  };
}

type TruckLoad = Pick<LoadListRow, "id" | "load_number" | "status" | "truck_id" | "first_pickup_at">;

const pickupMs = (l: TruckLoad) => {
  const t = l.first_pickup_at === null ? Number.NaN : Date.parse(l.first_pickup_at);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};
const byPickup = (a: TruckLoad, b: TruckLoad) => pickupMs(a) - pickupMs(b) || a.load_number.localeCompare(b.load_number, "en", { numeric: true }) || (a.id < b.id ? -1 : 1);

/**
 * The truck's loads on the card, from the room's active loads: `current`, the
 * load under way (any active status but assigned; the one the live view names
 * as the truck's load first, else the earliest first pickup), and `next`, the
 * earliest planned (assigned) load after it. Either may be null.
 */
export function truckLoads<L extends TruckLoad>(loads: readonly L[], truckId: string, activeLoadId: string | null): { current: L | null; next: L | null } {
  const on = loads.filter((l) => l.truck_id === truckId && (ACTIVE_STATUSES as readonly string[]).includes(l.status));
  const started = on.filter((l) => l.status !== "assigned").sort(byPickup);
  const planned = on.filter((l) => l.status === "assigned").sort(byPickup);
  const current = started.find((l) => l.id === activeLoadId) ?? started[0] ?? null;
  return { current, next: planned[0] ?? null };
}

/** A fuel level of this percent or less is low. */
export const LOW_FUEL_PERCENT = 15;
/** A fuel reading older than this many minutes is shown with its age (the engine never is: its time may be when the state began or when it was last reported). */
export const VITALS_STALE_MIN = 60;
export const ENGINE_TEXT: Record<EngineState, string> = { on: "Engine on", idle: "Idling", off: "Engine off" };
/** The engine of a truck with no signal: what it last reported, not a current state. */
export const ENGINE_LAST_TEXT: Record<EngineState, string> = { on: "Last reported: engine on", idle: "Last reported: idling", off: "Last reported: engine off" };

export interface VitalsReading {
  /** The reading's own time, as stored (ISO). */
  at: string;
  /** "now", "5 min ago", "3 h ago" (as the position line). */
  ago: string;
  /** Older than VITALS_STALE_MIN. */
  stale: boolean;
}
export interface VitalsView {
  fuel: (VitalsReading & { text: string; low: boolean }) | null;
  /** No age and no staleness: the provider's engine time is a reading time of unknown meaning. */
  engine: { state: EngineState; text: string; at: string } | null;
}

function reading(at: string | null | undefined, now: Date, tz: string): VitalsReading | null {
  if (!at) return null;
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return null;
  const ageMin = Math.max(0, Math.floor((now.getTime() - ms) / 60000));
  return { at, ago: relativeAge(ageMin, at, now, tz), stale: ageMin > VITALS_STALE_MIN };
}

/** What the card says of the fuel level and the engine; a part is null without a usable value and time (fuel also outside 0..100). Pure: `now` is a parameter. */
export function vitalsView(v: UnitVitals | null | undefined, now: Date, tz: string): VitalsView {
  if (!v) return { fuel: null, engine: null };
  const f = v.fuel_percent;
  const fuelAt = typeof f === "number" && Number.isFinite(f) && f >= 0 && f <= 100 ? reading(v.fuel_at, now, tz) : null;
  const low = typeof f === "number" && f <= LOW_FUEL_PERCENT;
  const engineAt = v.engine_state && Object.hasOwn(ENGINE_TEXT, v.engine_state) ? reading(v.engine_at, now, tz) : null;
  return {
    fuel: fuelAt ? { ...fuelAt, text: `${low ? "Low fuel" : "Fuel"} ${f}%`, low } : null,
    engine: engineAt && v.engine_state ? { state: v.engine_state, text: ENGINE_TEXT[v.engine_state], at: engineAt.at } : null,
  };
}
