// Calendar dates of invoices (Phase 5): due dates, age and overdue. A date is
// "YYYY-MM-DD", a calendar day (invoices.issued_on, due_on, paid_on); "today"
// is todayIn(tz) of the room, passed in by the caller. Arithmetic is on UTC
// calendar days, never on the server's clock. Pure.
import { utcToZonedLocal } from "@/lib/format/datetime";
import type { InvoiceStatus } from "@/types/database";
import { DEFAULT_TERMS_DAYS } from "./model";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** The UTC midnight of a real calendar date, or null. */
function utcDay(date: unknown): number | null {
  const m = typeof date === "string" ? DATE.exec(date) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null;
}

function format(t: number): string {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function must(date: string): number {
  const t = utcDay(date);
  if (t === null) throw new RangeError(`Invalid date: ${JSON.stringify(date)}`);
  return t;
}

/** Whether `v` is a real calendar date "YYYY-MM-DD" ("2026-02-30" is not). */
export function isCalendarDate(v: unknown): v is string {
  return utcDay(v) !== null;
}

/** `date` plus `days` calendar days. */
export function addDays(date: string, days: number): string {
  return format(must(date) + Math.trunc(days) * DAY_MS);
}

/**
 * `date` plus `years` calendar years, the day kept; Feb 29 in a year without
 * one becomes Feb 28 (as Postgres's `date + interval 'n years'`).
 */
export function addYears(date: string, years: number): string {
  must(date);
  const [y, m, d] = date.split("-").map(Number);
  const year = y + Math.trunc(years);
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(year, 4)}-${pad(m)}-${pad(Math.min(d, last))}`;
}

/** Calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((must(to) - must(from)) / DAY_MS);
}

/** The day of instant `iso` in zone `tz` ("YYYY-MM-DD"). */
export function dayIn(iso: string, tz: string): string {
  return utcToZonedLocal(iso, tz).slice(0, 10);
}

/** The payment terms of a new invoice: the customer's, else the room's default, else 30 days. */
export function paymentTermsDays(customerTerms: number | null | undefined, roomDefault: number | null | undefined): number {
  return customerTerms ?? roomDefault ?? DEFAULT_TERMS_DAYS;
}

/** The due date: the invoice date plus the terms. */
export function dueOn(issuedOn: string, termsDays: number): string {
  return addDays(issuedOn, termsDays);
}

/** Days since the invoice date (the Billed tab's "Days" column); never negative. */
export function invoiceAgeDays(issuedOn: string, today: string): number {
  return Math.max(0, daysBetween(issuedOn, today));
}

/** An issued invoice past its due date today. Paid and void invoices are never overdue. */
export function isOverdue(inv: { status: InvoiceStatus; due_on: string }, today: string): boolean {
  return inv.status === "issued" && daysBetween(inv.due_on, today) > 0;
}

/** Days past the due date of an overdue invoice; 0 otherwise. */
export function daysOverdue(inv: { status: InvoiceStatus; due_on: string }, today: string): number {
  return isOverdue(inv, today) ? daysBetween(inv.due_on, today) : 0;
}
