// A dispatcher's commission (migration 0047): a percent from a day on. Terms
// are never edited; a new percent is a new row. Pure.
import { isCalendarDate } from "@/lib/accounting/dates";
import { parsePercent2 } from "@/lib/percent";

export type CommissionInput = { percent: number; valid_from: string };

/** The posted terms (fields `percent`, `valid_from`), or field errors. */
export function parseCommission(form: FormData): { ok: true; value: CommissionInput } | { ok: false; fieldErrors: Record<string, string> } {
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const errors: Record<string, string> = {};
  const percentText = text("percent");
  const from = text("valid_from");
  const percent = parsePercent2(percentText);
  if (percentText === "") errors.percent = "required";
  else if (percent === null) errors.percent = "percent_invalid";
  if (from === "") errors.valid_from = "required";
  // The table's own range.
  else if (!isCalendarDate(from) || from < "2000-01-01" || from > "2100-12-31") errors.valid_from = "invalid_date";
  if (percent === null || Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { percent, valid_from: from } };
}

/** The terms in force on `today`: the latest that have begun, or null. */
export function currentCommission<T extends { valid_from: string }>(terms: readonly T[], today: string): T | null {
  return terms.filter((t) => t.valid_from <= today).reduce<T | null>((a, t) => (a === null || t.valid_from > a.valid_from ? t : a), null);
}
