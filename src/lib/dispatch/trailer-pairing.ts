// Is the assigned trailer with the truck? (spec 2026-11-29, phase C.) Pure:
// the clock is a parameter. A wrong "with the truck" is worse than none, so
// every limit errs towards "not paired".

import { formatMiles } from "@/lib/format/distance";
import { EARTH_RADIUS_MI, greatCircleMiles } from "./distance";
import { relativeAge, shortPlace } from "./truck-view";

export type TrailerFix = { lat: number; lng: number; speedMph: number | null; headingDeg: number | null; at: string; label: string | null };

/** A fix older than this many minutes is not current. */
export const PAIR_MAX_AGE_MIN = 120;
/** An assigned trailer's fix older than this many minutes (a day) reads "Last seen", whatever the distance: a dead tracker must not warn forever. */
export const LAST_SEEN_AFTER_MIN = 24 * 60;
/** Two fixes taken further apart than this many minutes are not comparable. */
export const PAIR_MAX_GAP_MIN = 15;
/** The distance allowed between two standing points (GPS spread). */
export const PAIR_BASE_MI = 0.5;
/** The most the movement between the two fixes may add to PAIR_BASE_MI. */
export const PAIR_MAX_ALLOWANCE_MI = 15;
/** This speed or more is moving. */
export const MOVING_MPH = 10;
/** "Moving with": the two fixes at most this many minutes apart. */
export const HOOK_MAX_GAP_MIN = 2;
/** "Moving with": headings within this many degrees. */
export const HOOK_MAX_HEADING_DEG = 30;
/** "Moving with": the older fix, carried forward, lands this close to the newer one. */
export const HOOK_MATCH_MI = 0.3;

const MIN_MS = 60000;
const EPS = 1e-9;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

const speedOf = (f: TrailerFix) => (typeof f.speedMph === "number" && Number.isFinite(f.speedMph) ? Math.max(0, f.speedMph) : 0);
const ageMin = (f: TrailerFix, now: Date) => (now.getTime() - Date.parse(f.at)) / MIN_MS;
const fresh = (f: TrailerFix, now: Date) => {
  const a = ageMin(f, now);
  return Number.isFinite(a) && a <= PAIR_MAX_AGE_MIN;
};
const older = (a: TrailerFix, b: TrailerFix) => (Date.parse(a.at) <= Date.parse(b.at) ? a : b);
const gapMs = (a: TrailerFix, b: TrailerFix) => Math.abs(Date.parse(a.at) - Date.parse(b.at));

/** The point reached from `from` along `headingDeg` after `miles` (great circle). */
function carry(from: { lat: number; lng: number }, headingDeg: number, miles: number) {
  const d = miles / EARTH_RADIUS_MI;
  const th = rad(headingDeg);
  const la = rad(from.lat);
  const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(th));
  const lng = rad(from.lng) + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
  return { lat: deg(lat), lng: deg(lng) };
}

/** Headings within HOOK_MAX_HEADING_DEG of each other (both known). */
function headingsAgree(a: number | null, b: number | null): boolean {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return false;
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d <= HOOK_MAX_HEADING_DEG;
}

/** The assigned trailer against the truck's fresh fix. */
function assignedState(truck: TrailerFix, trailer: TrailerFix, now: Date): "with_truck" | "away" | "last_seen" {
  if (ageMin(trailer, now) > LAST_SEEN_AFTER_MIN) return "last_seen";
  const miles = greatCircleMiles(truck, trailer);
  if (!fresh(trailer, now) || gapMs(truck, trailer) > PAIR_MAX_GAP_MIN * MIN_MS) return miles <= PAIR_BASE_MI + EPS ? "last_seen" : "away";
  const allowance = Math.min(PAIR_MAX_ALLOWANCE_MI, speedOf(older(truck, trailer)) * (gapMs(truck, trailer) / 3600000));
  return miles <= PAIR_BASE_MI + allowance + EPS ? "with_truck" : "away";
}

/** Another trailer that is moving with a moving truck: close in time, same way, and where the older fix says the newer one should be. */
function hooked(truck: TrailerFix, c: TrailerFix, now: Date): boolean {
  if (!fresh(c, now) || speedOf(c) < MOVING_MPH) return false;
  const gap = gapMs(truck, c);
  if (gap > HOOK_MAX_GAP_MIN * MIN_MS) return false;
  if (!headingsAgree(truck.headingDeg, c.headingDeg)) return false;
  const [from, to] = older(truck, c) === truck ? [truck, c] : [c, truck];
  const predicted = carry(from, from.headingDeg ?? 0, speedOf(from) * (gap / 3600000));
  return greatCircleMiles(predicted, to) <= HOOK_MATCH_MI + EPS;
}

export type TrailerView = {
  assigned: { state: "with_truck" } | { state: "away"; miles: number; label: string | null; at: string } | { state: "last_seen"; label: string | null; at: string } | null;
  /** besideAssigned: a trailer is assigned to the truck (with a point or without). */
  movingWith: { id: string; unit_number: string; besideAssigned: boolean } | null;
};

export function trailerView(input: {
  truck: TrailerFix | null;
  /** Null without an assigned trailer; a null fix when it has no point. */
  assigned: { id: string; fix: TrailerFix | null } | null;
  others: readonly { id: string; unit_number: string; fix: TrailerFix }[];
  now: Date;
}): TrailerView {
  const { truck, assigned, others, now } = input;
  const truckFresh = truck !== null && fresh(truck, now);
  let a: TrailerView["assigned"] = null;
  let withTruck = false;
  if (assigned?.fix) {
    const f = assigned.fix;
    if (!truck || !truckFresh) a = { state: "last_seen", label: f.label, at: f.at };
    else {
      const st = assignedState(truck, f, now);
      withTruck = st === "with_truck";
      a = st === "with_truck" ? { state: "with_truck" } : st === "away" ? { state: "away", miles: greatCircleMiles(truck, f), label: f.label, at: f.at } : { state: "last_seen", label: f.label, at: f.at };
    }
  }
  let movingWith: TrailerView["movingWith"] = null;
  if (truck && truckFresh && speedOf(truck) >= MOVING_MPH && !withTruck) {
    const hits = others.filter((o) => o.id !== assigned?.id && hooked(truck, o.fix, now));
    if (hits.length === 1) movingWith = { id: hits[0].id, unit_number: hits[0].unit_number, besideAssigned: assigned !== null };
  }
  return { assigned: a, movingWith };
}

/** "3.4 mi" under 10 miles, "118 mi" from 10, "1,804 mi" with thousands. */
export function milesText(mi: number): string {
  const tenth = Math.round(mi * 10) / 10;
  return tenth < 10 ? `${tenth.toFixed(1)} mi` : `${formatMiles(mi)} mi`;
}

export type TrailerLine = {
  text: string;
  tone: "ok" | "warn" | "muted" | "plain";
  state: "with_truck" | "away" | "last_seen" | "moving_with";
  /** The moving-with line: the unit number inside `text` is a link to this trailer. */
  trailerId?: string;
  unit?: string;
};

/** The card's trailer lines; a place is the provider's label trimmed to "City, ST" (shortPlace), as the truck list shows it. */
export function trailerLines(view: TrailerView, now: Date, tz: string): TrailerLine[] {
  const ago = (at: string) => relativeAge(Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / MIN_MS)), at, now, tz);
  const lines: TrailerLine[] = [];
  const a = view.assigned;
  if (a?.state === "with_truck") lines.push({ text: "With the truck", tone: "ok", state: "with_truck" });
  else if (a?.state === "away") lines.push({ text: ["Not with the truck", `${milesText(a.miles)} away`, shortPlace(a.label), ago(a.at)].filter(Boolean).join(" · "), tone: "warn", state: "away" });
  else if (a?.state === "last_seen") lines.push({ text: ["Last seen", [shortPlace(a.label), ago(a.at)].filter(Boolean).join(" · ")].join(" "), tone: "muted", state: "last_seen" });
  if (view.movingWith) {
    const m = view.movingWith;
    lines.push({ text: `Samsara sees ${m.unit_number} moving with the truck`, tone: m.besideAssigned ? "warn" : "plain", state: "moving_with", trailerId: m.id, unit: m.unit_number });
  }
  return lines;
}
