// Server-side parsing of master-data forms (spec 5.7: "проверка на сервере,
// ошибки у полей"). One declarative schema per entity; every field gets a
// normalised value or one error code (errorMessage() turns codes into text).
// Pure: imported by client forms and by the seed script.
import { safeNextPath } from "@/lib/auth/safe-next";
import { parseFleetChoice } from "@/lib/fleet/options";
import { plausibleDateError, type PlausibleDateKind } from "@/lib/format/date-range";
import { normalizeUsPhone, isUsState } from "@/lib/format/us";
import { isIsoDate } from "@/lib/grid/url-state";
import { isUuid } from "@/lib/shell/choices";
import type { TabRule } from "./list";

/** What a form action returns: a code for the whole form, codes per field, and the posted strings to refill the inputs. */
export interface FormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
  /**
   * Set when the row was written but a later step failed (the audit row): the
   * form then posts this id and updated_at, so Save again is an edit of the
   * saved row, not a duplicate or a conflict.
   */
  saved?: { id: string; updatedAt: string };
}

export type FieldSpec =
  | { kind: "text"; required?: boolean; max?: number }
  | { kind: "code"; required?: boolean; max?: number }
  | { kind: "enum"; values: readonly string[]; required?: boolean }
  /** A preset of `values` or a room's own option, "option:<uuid>" (fleet lists, 0032); "custom" itself is refused. */
  | { kind: "fleet_choice"; values: readonly string[]; required?: boolean }
  /** An ELD's MAC address, normalised to "00:1A:2B:3C:4D:5E" (0032). */
  | { kind: "mac"; required?: boolean }
  /** A toll transponder number (iPass, E-ZPass): upper case, no spaces, letters, digits and dashes, up to 30 (0032). */
  | { kind: "toll_device"; required?: boolean }
  | { kind: "int"; min: number; max: number; required?: boolean }
  /** `invalid`: the code of a value that is not a number (default "invalid"; "invalid_miles" for miles). */
  | { kind: "decimal"; min: number; max: number; scale: number; required?: boolean; invalid?: string }
  | { kind: "date" | "state" | "email" | "phone" | "zip" | "vin" | "digits" | "uuid"; required?: boolean; max?: number }
  | { kind: "bool" }
  | { kind: "tags"; maxItems: number; maxLength: number };

export type Parsed<S extends Record<string, FieldSpec>> = { [K in keyof S]: string | number | boolean | string[] | null };

export type ParseResult =
  | { ok: true; value: Record<string, string | number | boolean | string[] | null> }
  | { ok: false; fieldErrors: Record<string, string> };

/** Default maximum length of text-like kinds. */
const DEFAULT_MAX: Partial<Record<FieldSpec["kind"], number>> = { text: 200, code: 20, email: 200, digits: 20 };

const CODE_RE = /^[A-Z0-9-]+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ZIP_RE = /^\d{5}(-\d{4})?$/;
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** Twelve hex digits once the usual separators (colons, dashes, dots, spaces) are taken out. */
const MAC_DIGITS_RE = /^[0-9A-F]{12}$/;
/** trucks.toll_device_number's own check. */
const TOLL_DEVICE_RE = /^[A-Z0-9-]{1,30}$/;
/** Whole numbers; a comma only between groups of three, the first group starting with 1–9 ("42,000"; not "4,12" or "0,500"). */
const INT_RE = /^-?([1-9]\d{0,2}(,\d{3})+|\d+)$/;
/** A comma only between groups of three digits in the whole part, the first group starting with 1–9 ("12,500.5"); "4,12" and "0,500" are not numbers. */
const DECIMAL_RE = /^-?(([1-9]\d{0,2}(,\d{3})+|\d+)(\.\d*)?|\.\d+)$/;

type Value = string | number | boolean | string[] | null;
type Outcome = { value: Value } | { error: string };

function raw(input: FormData | Record<string, string>, key: string): string {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v : "";
}

function parseField(spec: FieldSpec, input: string): Outcome {
  if (spec.kind === "bool") return { value: input === "on" || input === "true" };

  if (spec.kind === "tags") {
    const tags: string[] = [];
    for (const part of input.split(",")) {
      const t = part.trim().toLowerCase();
      if (!t || tags.includes(t)) continue;
      if (t.length > spec.maxLength) return { error: "too_long" };
      tags.push(t);
    }
    return tags.length > spec.maxItems ? { error: "too_long" } : { value: tags };
  }

  const s = input.trim();
  if (s === "") return spec.required ? { error: "required" } : { value: null };
  const max =
    spec.kind === "int" || spec.kind === "decimal" || spec.kind === "enum" || spec.kind === "fleet_choice" || spec.kind === "mac" || spec.kind === "toll_device"
      ? undefined
      : (spec.max ?? DEFAULT_MAX[spec.kind]);
  if (max !== undefined && s.length > max) return { error: "too_long" };

  switch (spec.kind) {
    case "text":
      return { value: s };
    case "code": {
      const v = s.toUpperCase();
      return CODE_RE.test(v) ? { value: v } : { error: "invalid" };
    }
    case "enum":
      return spec.values.includes(s) ? { value: s } : { error: "invalid" };
    case "fleet_choice":
      return parseFleetChoice(s, spec.values);
    case "mac": {
      // "001a2b3c4d5e", "00-1A-2B-3C-4D-5E", "00:1a:2b:3c:4d:5e", "001A.2B3C.4D5E": one address.
      const digits = s.length > 40 ? "" : s.replace(/[\s:.-]+/g, "").toUpperCase();
      return MAC_DIGITS_RE.test(digits) ? { value: digits.match(/../g)!.join(":") } : { error: "invalid_mac" };
    }
    case "toll_device": {
      const v = s.replace(/\s+/g, "").toUpperCase();
      return TOLL_DEVICE_RE.test(v) ? { value: v } : { error: "invalid_toll_device" };
    }
    case "int": {
      if (!INT_RE.test(s)) return { error: "invalid" };
      const n = Number(s.replace(/,/g, ""));
      return n < spec.min || n > spec.max ? { error: "out_of_range" } : { value: n };
    }
    case "decimal": {
      if (!DECIMAL_RE.test(s)) return { error: spec.invalid ?? "invalid" };
      const t = s.replace(/,/g, "");
      const f = 10 ** spec.scale;
      const n = Math.round(Number(t) * f) / f;
      return n < spec.min || n > spec.max ? { error: "out_of_range" } : { value: n };
    }
    case "date":
      return isIsoDate(s) ? { value: s } : { error: "invalid_date" };
    case "state": {
      const v = s.toUpperCase();
      return isUsState(v) ? { value: v } : { error: "invalid_state" };
    }
    case "email": {
      const v = s.toLowerCase();
      return EMAIL_RE.test(v) ? { value: v } : { error: "invalid_email" };
    }
    case "phone": {
      const v = normalizeUsPhone(s);
      return v ? { value: v } : { error: "invalid_phone" };
    }
    case "zip":
      return ZIP_RE.test(s) ? { value: s } : { error: "invalid_zip" };
    case "vin": {
      // Spaces and dashes are how a VIN gets pasted, not part of it (R-7).
      const v = s.replace(/[\s-]+/g, "").toUpperCase();
      return VIN_RE.test(v) ? { value: v } : { error: "invalid_vin" };
    }
    case "digits":
      return /^\d+$/.test(s) ? { value: s } : { error: "invalid" };
    case "uuid":
      return isUuid(s) ? { value: s.toLowerCase() } : { error: "invalid" };
  }
}

/** Every field of `schema` parsed from `input`: all values, or every field's error code. */
export function parseForm<S extends Record<string, FieldSpec>>(
  input: FormData | Record<string, string>,
  schema: S,
): { ok: true; value: Parsed<S> } | { ok: false; fieldErrors: Record<string, string> } {
  const value: Record<string, Value> = {};
  const fieldErrors: Record<string, string> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const r = parseField(spec, raw(input, key));
    if ("error" in r) fieldErrors[key] = r.error;
    else value[key] = r.value;
  }
  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, value: value as Parsed<S> };
}

/**
 * `result` with each date field of `fields` held to its plausible range for
 * the room's `today` (ACC-6, src/lib/format/date-range.ts): a field that
 * already has an error, is blank or is not a date is left as it is; every
 * other field's error is kept, so a form reports everything in one pass.
 */
export function withPlausibleDates(result: ParseResult, input: FormData | Record<string, string>, fields: Record<string, PlausibleDateKind>, today: string): ParseResult {
  const errors: Record<string, string> = {};
  for (const [key, kind] of Object.entries(fields)) {
    if (!result.ok && Object.hasOwn(result.fieldErrors, key)) continue;
    const v = raw(input, key).trim();
    if (v === "" || !isIsoDate(v)) continue;
    const code = plausibleDateError(v, kind, today);
    if (code) errors[key] = code;
  }
  if (Object.keys(errors).length === 0) return result;
  return { ok: false, fieldErrors: { ...(result.ok ? {} : result.fieldErrors), ...errors } };
}

/** The posted strings, to refill the form after a failed save (Next's own `$ACTION…` fields and files left out). */
export function formValues(input: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of input) if (typeof v === "string" && !k.startsWith("$ACTION")) out[k] = v;
  return out;
}

/** The tabs of a list (its ListSpec) and the saved row's values, to find the tab that shows the row. */
export interface SavedListPlace {
  spec: { tabs: Record<string, TabRule>; defaultTab: string };
  /** The values just written (the parsed form): the columns the tab rules read. */
  row: Record<string, unknown>;
  /** A new record (fix round 1, ruling 3): the search, filters and page are dropped so it is in view; an edit keeps them. */
  created: boolean;
}

/**
 * Whether a live tab's rule holds `row`. A column the row does not carry
 * cannot be judged and counts as a match, so an unknown never moves the list.
 */
export function tabHolds(rule: TabRule, row: Record<string, unknown>): boolean {
  const known = (c: string) => Object.hasOwn(row, c);
  for (const [c, v] of Object.entries(rule.eq ?? {})) if (known(c) && row[c] !== v) return false;
  for (const [c, vs] of Object.entries(rule.in ?? {})) if (known(c) && !vs.includes(row[c] as string)) return false;
  for (const c of rule.isNull ?? []) if (known(c) && row[c] !== null) return false;
  return true;
}

/**
 * Where a successful save goes: the list the dialog was opened from
 * (`returnTo`, user input, so only a path under `pathname`) with the dialog
 * closed and the saved record open. With `place` (m8): when the tab on
 * screen does not hold a new record (a new driver in Pre-hire while the
 * list shows Active), the list moves to the first tab that does, on page 1.
 * An edit never moves the list (group 2, point 17): when the tab no longer
 * holds the record, the record closes and `moved=<id>&to=<tab>` asks the
 * page for a note (movedTarget). An edit on the Archived tab stays there: a
 * form does not archive. A create from the Archived tab leaves it (the new
 * record is not archived) for the tab that holds the record, or the list's
 * default tab. After a create the search, every filter (`f.*`) and the
 * page are dropped too, so the new record is in the list; an edit keeps the
 * selection the person was looking at.
 */
export function savedRecordHref(returnTo: unknown, pathname: string, id: string, place?: SavedListPlace): string {
  const back = safeNextPath(returnTo, pathname);
  const u = new URL(back, "https://tms.internal");
  const target = u.pathname === pathname ? u : new URL(pathname, "https://tms.internal");
  target.searchParams.delete("new");
  target.searchParams.delete("edit");
  if (place?.created) {
    target.searchParams.delete("q");
    target.searchParams.delete("page");
    for (const k of [...target.searchParams.keys()]) if (k.startsWith("f.")) target.searchParams.delete(k);
  }
  if (place) {
    const { tabs, defaultTab } = place.spec;
    const posted = target.searchParams.get("tab");
    const current = posted !== null && Object.hasOwn(tabs, posted) ? posted : defaultTab;
    const rule = tabs[current];
    if (rule?.archived && place.created) {
      // The Archived tab never holds a new record (stream P, P-1): the default
      // tab when it holds it, else the first status tab (one with a rule) that
      // does, else the list's default tab.
      const holds = (k: string) => Object.hasOwn(tabs, k) && !tabs[k].archived && tabHolds(tabs[k], place.row);
      const isStatusTab = (k: string) => Boolean(tabs[k].eq ?? tabs[k].in ?? tabs[k].isNull);
      const next = holds(defaultTab) ? defaultTab : (Object.keys(tabs).find((k) => isStatusTab(k) && holds(k)) ?? defaultTab);
      if (next === defaultTab) target.searchParams.delete("tab");
      else target.searchParams.set("tab", next);
      target.searchParams.delete("page");
    } else if (rule && !rule.archived && !tabHolds(rule, place.row)) {
      const next = Object.keys(tabs).find((k) => !tabs[k].archived && tabHolds(tabs[k], place.row));
      if (place.created) {
        if (next !== undefined) {
          if (next === defaultTab) target.searchParams.delete("tab");
          else target.searchParams.set("tab", next);
          target.searchParams.delete("page");
        }
      } else {
        // Group 2, point 17 (A1): an edit keeps the tab and the page; the record that left them is named in a note.
        target.searchParams.delete("id");
        target.searchParams.delete("moved");
        target.searchParams.delete("to");
        target.searchParams.set("moved", id);
        target.searchParams.set("to", next ?? defaultTab);
        return `${target.pathname}?${target.searchParams.toString()}`;
      }
    }
  }
  // The open record last, wherever the list's URL had it; an earlier moved note goes.
  target.searchParams.delete("moved");
  target.searchParams.delete("to");
  target.searchParams.delete("id");
  target.searchParams.set("id", id);
  return `${target.pathname}?${target.searchParams.toString()}`;
}

/** The moved note's record and tab (savedRecordHref): only a uuid and a tab of the list, else null. */
export function movedTarget(spec: { tabs: Record<string, TabRule> }, params: Record<string, string | string[] | undefined>): { id: string; to: string } | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const id = one(params.moved);
  const to = one(params.to);
  if (!isUuid(id) || to === undefined || !Object.hasOwn(spec.tabs, to)) return null;
  return { id, to };
}
