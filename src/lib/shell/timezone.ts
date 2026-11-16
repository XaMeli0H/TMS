// The personal time zone choice as the header control and Settings › Profile
// show it. Pure: plain data in, plain data out, so the labels are tested
// without a browser and computed once on the server (no hydration drift
// between the server's and the browser's time zone data).
import { displayZone, US_TIMEZONES, usTimezoneName, zoneShortLabel } from "@/lib/format/datetime";

export type TimezoneOption = {
  /** null: "Same as company" (profiles.timezone = null). */
  value: string | null;
  label: string;
};

export type TimezoneMenuModel = {
  /** The zone event times are shown in now: the personal one, else the room's. */
  shown: string;
  /** "CT": the trigger's text. */
  short: string;
  /** "Times are shown in Central time (CT), the company's zone". */
  title: string;
  /** "Same as company (Central)" first, then each allowed zone: "Pacific (PT)". */
  options: TimezoneOption[];
  /** The option that is chosen now (null: same as company). */
  current: string | null;
};

/** "Pacific (PT)". */
export function timezoneOptionLabel(tz: string, now: Date = new Date()): string {
  return `${usTimezoneName(tz)} (${zoneShortLabel(tz, now)})`;
}

/** "Same as company (Central)". */
export function sameAsCompanyLabel(roomTz: string): string {
  return `Same as company (${usTimezoneName(roomTz)})`;
}

export function timezoneMenuModel(personal: string | null | undefined, roomTz: string, now: Date = new Date()): TimezoneMenuModel {
  const shown = displayZone(personal, roomTz);
  const current = shown === personal ? personal : null;
  const short = zoneShortLabel(shown, now);
  const whose = current === null ? ", the company's zone" : "";
  return {
    shown,
    short,
    title: `Times are shown in ${usTimezoneName(shown)} time (${short})${whose}`,
    options: [{ value: null, label: sameAsCompanyLabel(roomTz) }, ...US_TIMEZONES.map((z) => ({ value: z.value, label: timezoneOptionLabel(z.value, now) }))],
    current,
  };
}

/**
 * The zone preselected at first sign-in: the browser's when it is one of the
 * allowed zones, else the room's.
 */
export function initialTimezone(browserTz: string | null | undefined, roomTz: string): string {
  return displayZone(browserTz, roomTz);
}
