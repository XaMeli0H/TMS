// How long an accident case has been open and in its current status, in calendar days
// of the room's zone (not 24-hour periods, so midnight and the DST change count right). Pure.
import { todayIn } from "@/lib/format/datetime";
import { ACCIDENT_STATUSES } from "@/lib/safety/model";
import type { Accident } from "@/types/database";

type DaysInput = Pick<Accident, "occurred_at" | "status" | "closed_at" | "status_changed_at">;

/** Whole days from one "YYYY-MM-DD" to another (UTC midnights, so no DST drift). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const local = (iso: string, tz: string) => todayIn(tz, new Date(iso));

export function accidentDays(a: DaysInput, today: string, tz: string): { open: number; inStatus: number | null } {
  const closed = a.status === "closed";
  const end = closed && a.closed_at ? local(a.closed_at, tz) : today;
  const open = Math.max(0, daysBetween(local(a.occurred_at, tz), end));
  if (closed) return { open, inStatus: null };
  return { open, inStatus: Math.max(0, daysBetween(local(a.status_changed_at, tz), today)) };
}

const plural = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** "Open 12 days · Waiting on insurance for 3 days", "Open 28 days · back to Open 3 days ago", "Closed after 15 days". */
export function caseLine(a: DaysInput & Pick<Accident, "created_at">, today: string, tz: string): string {
  const { open, inStatus } = accidentDays(a, today, tz);
  if (a.status === "closed") return open === 0 ? "Closed the same day" : `Closed after ${plural(open)}`;
  const head = open === 0 ? "Opened today" : `Open ${plural(open)}`;
  const n = inStatus ?? 0;
  if (a.status === "open") {
    // A case never moved has status_changed_at = created_at (0034): nothing to add. One moved back to Open,
    // or reopened, says when ("Open 28 days · Open for 3 days" would contradict itself).
    if (Date.parse(a.status_changed_at) <= Date.parse(a.created_at)) return head;
    return `${head} · back to Open ${n === 0 ? "today" : `${plural(n)} ago`}`;
  }
  const label = ACCIDENT_STATUSES.find((s) => s.value === a.status)?.label ?? a.status;
  return `${head} · ${label} ${n === 0 ? "since today" : `for ${plural(n)}`}`;
}
