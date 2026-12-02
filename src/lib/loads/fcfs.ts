// FCFS stops (group 3, point 5): a first-come, first-served stop has opening
// hours instead of an appointment. The start is when it opens, the optional
// end is when it closes; without a close time the driver has until the end of
// the opening day.
import { addDays } from "@/lib/accounting/dates";
import { formatWindow, todayIn, zonedTimeToUtc, type ZoneOption } from "@/lib/format/datetime";

/** The stop's window as text; an FCFS stop reads "FCFS Wed 12/3 8:00 AM–4:00 PM". */
export function formatStopWindow(startIso: string, endIso: string | null, tz: string, fcfs: boolean, now: Date = new Date(), opts: ZoneOption = {}): string {
  return fcfsText(fcfs, formatWindow(startIso, endIso, tz, now, opts));
}

/**
 * The latest instant the stop can be made on time. An appointment: its end, or
 * its start without one (as before). FCFS: its close time, or the last
 * millisecond of the opening's local day.
 */
export function stopDeadline(startIso: string, endIso: string | null, tz: string, fcfs: boolean): string {
  if (endIso !== null) return endIso;
  if (!fcfs) return startIso;
  const next = addDays(todayIn(tz, new Date(startIso)), 1);
  // US zones change clocks at 2 AM, so local midnight always exists.
  const midnight = zonedTimeToUtc(`${next}T00:00`, tz);
  return new Date(Date.parse(midnight ?? startIso) - 1).toISOString();
}

/** A time text with "FCFS " before it when the stop is first come, first served. */
export const fcfsText = (fcfs: boolean | null | undefined, text: string): string => (fcfs ? `FCFS ${text}` : text);
