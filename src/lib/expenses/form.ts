// The expense form (Phase 11): server-side parsing, every field its value or
// one error code (src/lib/errors/messages.ts). Money is typed in dollars and
// kept in integer cents; gallons with up to three decimals; the odometer in
// miles with one. The rules are the table's (migration 0016): gallons
// required for fuel, allowed for DEF, refused for the rest; the day not after
// `today` (todayIn of the room). Pure: the form and the seed import it.
import { addYears, isCalendarDate } from "@/lib/accounting/dates";
import { withValues } from "@/lib/errors/messages";
import { parseDollarsToCents } from "@/lib/format/money";
import { isUsState } from "@/lib/format/us";
import type { UnitExpenseKind } from "@/types/database";
import { gallonsAllowed, gallonsRequired, isExpenseKind, MAX_EXPENSE_CENTS, MAX_EXPENSE_NOTES, MAX_EXPENSE_VENDOR, MAX_GALLONS, MAX_LOAD_NUMBER, MAX_ODOMETER_MI } from "./model";

/** The fields of unit_expenses a person writes, and the load as its number (the action finds its id). */
export interface ExpenseFields {
  kind: UnitExpenseKind;
  occurred_on: string;
  truck_id: string;
  driver_id: string | null;
  amount_cents: number;
  gallons: number | null;
  state: string | null;
  vendor: string | null;
  odometer_mi: number | null;
  notes: string | null;
}

export type ParsedExpense = { fields: ExpenseFields; loadNumber: string | null };

type Input = FormData | Record<string, string>;
const raw = (input: Input, key: string): string => {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v.trim() : "";
};
const chars = (s: string) => [...s].length;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Whole part with optional thousands commas, then up to `scale` decimals. */
const decimalRe = (scale: number) => new RegExp(`^(([1-9]\\d{0,2}(,\\d{3})+)|\\d+)(\\.\\d{0,${scale}})?$`);
const GALLONS_RE = decimalRe(3);
const MILES_RE = decimalRe(1);

/** "125.5" → 125500 thousandths of a gallon; null when it is not such a number. Integer arithmetic. */
export function parseThousandths(v: string): number | null {
  const s = v.trim();
  if (!GALLONS_RE.test(s)) return null;
  const [whole, frac = ""] = s.replace(/,/g, "").split(".");
  return Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
}

/** "125,000.5" → 1250005 tenths of a mile; null when it is not such a number. */
export function parseTenths(v: string): number | null {
  const s = v.trim();
  if (!MILES_RE.test(s)) return null;
  const [whole, frac = ""] = s.replace(/,/g, "").split(".");
  return Number(whole) * 10 + Number(frac.padEnd(1, "0"));
}

/**
 * Codes: required, invalid_choice, invalid_date, date_in_future,
 * date_window:<from>:<today> (more than EXPENSE_YEARS_BACK years ago),
 * invalid_money, amount_not_positive (an amount or gallons of zero),
 * out_of_range, invalid_gallons, gallons_required,
 * gallons_not_allowed, invalid_state, invalid_miles, too_long, invalid.
 */
/** How far back an expense may be dated, in years (QA MON-3; the guard of migration 0024 says the same). */
export const EXPENSE_YEARS_BACK = 5;

/** The first day an expense may be dated when today (todayIn of the room) is `today`. */
export const firstExpenseDay = (today: string): string => addYears(today, -EXPENSE_YEARS_BACK);

export function parseExpense(input: Input, today: string): { ok: true; value: ParsedExpense } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const kind = raw(input, "kind");
  if (!isExpenseKind(kind)) errors.kind = kind === "" ? "required" : "invalid_choice";

  const day = raw(input, "occurred_on");
  if (day === "") errors.occurred_on = "required";
  else if (!isCalendarDate(day)) errors.occurred_on = "invalid_date";
  else if (day > today) errors.occurred_on = "date_in_future";
  else if (day < firstExpenseDay(today)) errors.occurred_on = withValues("date_window", firstExpenseDay(today), today);

  const truck = raw(input, "truck_id");
  if (truck === "") errors.truck_id = "required";
  else if (!UUID.test(truck)) errors.truck_id = "invalid";
  const driver = raw(input, "driver_id");
  if (driver !== "" && !UUID.test(driver)) errors.driver_id = "invalid";

  let amount = 0;
  const amountRaw = raw(input, "amount");
  if (amountRaw === "") errors.amount = "required";
  else {
    const cents = parseDollarsToCents(amountRaw);
    if (cents === null) errors.amount = "invalid_money";
    else if (cents === 0) errors.amount = "amount_not_positive";
    else if (cents > MAX_EXPENSE_CENTS) errors.amount = "out_of_range";
    else amount = cents;
  }

  let gallons: number | null = null;
  const gallonsRaw = raw(input, "gallons");
  if (isExpenseKind(kind)) {
    if (gallonsRaw === "") {
      if (gallonsRequired(kind)) errors.gallons = "gallons_required";
    } else if (!gallonsAllowed(kind)) errors.gallons = "gallons_not_allowed";
    else {
      const g = parseThousandths(gallonsRaw);
      if (g === null) errors.gallons = "invalid_gallons";
      else if (g === 0) errors.gallons = "amount_not_positive";
      else if (g > MAX_GALLONS * 1000) errors.gallons = "out_of_range";
      else gallons = g / 1000;
    }
  }

  const stateRaw = raw(input, "state").toUpperCase();
  if (stateRaw !== "" && !isUsState(stateRaw)) errors.state = "invalid_state";

  const vendor = raw(input, "vendor");
  if (chars(vendor) > MAX_EXPENSE_VENDOR) errors.vendor = "too_long";
  const notes = raw(input, "notes");
  if (chars(notes) > MAX_EXPENSE_NOTES) errors.notes = "too_long";

  let odometer: number | null = null;
  const odoRaw = raw(input, "odometer_mi");
  if (odoRaw !== "") {
    const t = parseTenths(odoRaw);
    if (t === null) errors.odometer_mi = "invalid_miles";
    else if (t > MAX_ODOMETER_MI * 10) errors.odometer_mi = "out_of_range";
    else odometer = t / 10;
  }

  const load = raw(input, "load_number");
  if (chars(load) > MAX_LOAD_NUMBER) errors.load_number = "too_long";

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: {
      fields: {
        kind: kind as UnitExpenseKind,
        occurred_on: day,
        truck_id: truck.toLowerCase(),
        driver_id: driver === "" ? null : driver.toLowerCase(),
        amount_cents: amount,
        gallons,
        state: stateRaw === "" ? null : stateRaw,
        vendor: vendor === "" ? null : vendor,
        odometer_mi: odometer,
        notes: notes === "" ? null : notes,
      },
      loadNumber: load === "" ? null : load,
    },
  };
}
