// Server-side parsing of the load form. Load fields go through the Phase 1
// parser; stop and charge rows are posted as "stops.<i>.<field>" and
// "charges.<i>.<field>". Appointment windows are typed in each stop's place
// zone ("YYYY-MM-DDTHH:mm") and stored as instants (global constraints).
// Pure: imported by the client form and the seed script.
import { parseDollarsToCents } from "@/lib/format/money";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { type FieldSpec, parseForm } from "@/lib/masterdata/form";
import type { ChargeKind, LoadType, StopType } from "@/types/database";
import { CHARGE_KINDS, LOAD_TYPES, MAX_CHARGES, MAX_STOPS } from "./model";
import { type ChargeInput, type LoadInput, type StopInput, TEXT_LIMITS, validateLoadInput } from "./validate";

type Input = FormData | Record<string, string>;

/** The load's own fields; also the client form's rules for its error sentences (fieldErrorMessage). */
export const LOAD_FIELDS = {
  customer_id: { kind: "uuid", required: true },
  customer_ref: { kind: "text", max: TEXT_LIMITS.customer_ref },
  load_type: { kind: "enum", values: LOAD_TYPES.map((t) => t.value), required: true },
  dispatcher_member_id: { kind: "uuid" },
  sales_rep_member_id: { kind: "uuid" },
  driver_id: { kind: "uuid" },
  co_driver_id: { kind: "uuid" },
  truck_id: { kind: "uuid" },
  trailer_id: { kind: "uuid" },
  commodity: { kind: "text", max: TEXT_LIMITS.commodity },
  weight_lb: { kind: "int", min: 0, max: 100000 },
  loaded_mi: { kind: "decimal", min: 0, max: 10000, scale: 1, invalid: "invalid_miles" },
  empty_mi: { kind: "decimal", min: 0, max: 10000, scale: 1, invalid: "invalid_miles" },
  notes: { kind: "text", max: TEXT_LIMITS.notes },
} as const satisfies Record<string, FieldSpec>;

const STOP_TYPES: readonly StopType[] = ["pickup", "delivery"];
const ROW_KEY = /^(stops|charges)\.(\d{1,4})\.[a-z_]+$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** "12.36": more than one decimal that is not a zero ("12.30" is 12.3 and fine). */
export function tooManyDecimals(text: string): boolean {
  const m = /\.(\d*)$/.exec(text.trim());
  return m !== null && m[1].replace(/0+$/, "").length > 1;
}

function keysOf(input: Input): string[] {
  return input instanceof FormData ? [...new Set(input.keys())] : Object.keys(input);
}

function raw(input: Input, key: string): string {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v.trim() : "";
}

/** Posted row indexes of `group` (at most 4 digits), in numeric order; at most `cap` of them. */
export function rowIndexes(input: Input, group: "stops" | "charges", cap = Infinity): number[] {
  const set = new Set<number>();
  for (const k of keysOf(input)) {
    const m = ROW_KEY.exec(k);
    if (m && m[1] === group) set.add(Number(m[2]));
  }
  return [...set].sort((a, b) => a - b).slice(0, cap);
}

/** Each field of `schema` parsed on its own: the good values are kept whatever the others do (review P1). */
function parseEach(input: Input, schema: Record<string, FieldSpec>, errors: Record<string, string>): Record<string, string | number | boolean | string[] | null> {
  const value: Record<string, string | number | boolean | string[] | null> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const r = parseForm(input, { [key]: spec });
    if (r.ok) value[key] = r.value[key];
    else Object.assign(errors, r.fieldErrors);
  }
  return value;
}

/** A wall-clock time in the place's zone → ISO, or the field's error code; `unknown` when the zone is not known (the place carries the error). */
function localToUtc(local: string, tz: string | undefined, required: boolean): { value: string | null } | { error: string } | { unknown: true } {
  if (local === "") return required ? { error: "required" } : { value: null };
  if (!LOCAL.test(local)) return { error: "invalid" };
  if (tz === undefined) return { unknown: true }; // the place's error is reported on place_id, not here
  const iso = zonedTimeToUtc(local, tz);
  if (iso !== null) return { value: iso };
  // Well formed: either a day that does not exist ("2026-02-30") or a time the clocks skip.
  return zonedTimeToUtc(`${local.slice(0, 10)}T12:00`, tz) === null ? { error: "invalid" } : { error: "nonexistent_time" };
}

/** Validator keys of a stop's window → the form's input names. */
const FORM_FIELD: Record<string, string> = { appointment_start: "start_local", appointment_end: "end_local" };

/**
 * The posted load form → a LoadInput that passed validateLoadInput, or every
 * field error keyed by the posted input names ("stops.<i>.start_local", even
 * when rows were removed or a blank charge row was dropped). `placeTimezones`
 * maps each offered place id to its zone; a place outside it is invalid_choice
 * (on the place only: its times are not judged). A charge row with empty
 * amount and description is dropped.
 *
 * Each field is parsed on its own and keeps its value when another field
 * fails; the shape checks of validateLoadInput are reported only for fields
 * whose input was read (a placeholder never produces an error), and the
 * route checks ("stops") only when every stop's type was read.
 */
export function parseLoadForm(
  input: Input,
  ctx: { placeTimezones: Record<string, string> },
): { ok: true; value: LoadInput } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  /** Posted names whose value in `value` is a placeholder: the validator does not judge them. */
  const placeholder = new Set<string>();
  const b = parseEach(input, LOAD_FIELDS, errors);
  // Miles are kept to one decimal (numeric(10,1)): more is refused, never rounded silently (QA ops, OPS-7).
  for (const k of ["loaded_mi", "empty_mi"] as const) {
    if (Object.hasOwn(b, k) && b[k] !== null && tooManyDecimals(raw(input, k))) {
      errors[k] = "miles_one_decimal";
      delete b[k];
    }
  }
  for (const k of Object.keys(LOAD_FIELDS)) if (!Object.hasOwn(b, k)) placeholder.add(k);

  const stopRows = rowIndexes(input, "stops", MAX_STOPS + 1);
  const stops: StopInput[] = [];
  let everyTypeRead = true;
  for (const n of stopRows) {
    const k = `stops.${n}`;
    const v = parseEach(
      input,
      {
        [`${k}.id`]: { kind: "uuid" },
        [`${k}.stop_type`]: { kind: "enum", values: STOP_TYPES, required: true },
        [`${k}.place_id`]: { kind: "uuid", required: true },
        [`${k}.reference`]: { kind: "text", max: TEXT_LIMITS.reference },
        [`${k}.notes`]: { kind: "text", max: TEXT_LIMITS.stop_notes },
      },
      errors,
    );
    for (const f of ["stop_type", "place_id", "reference", "notes"]) if (!Object.hasOwn(v, `${k}.${f}`)) placeholder.add(`${k}.${f}`);
    if (!Object.hasOwn(v, `${k}.stop_type`)) everyTypeRead = false;
    const placeId = (v[`${k}.place_id`] as string | null | undefined) ?? null;
    const tz = placeId !== null && Object.hasOwn(ctx.placeTimezones, placeId) ? ctx.placeTimezones[placeId] : undefined;
    if (placeId !== null && tz === undefined) errors[`${k}.place_id`] = "invalid_choice";
    const start = localToUtc(raw(input, `${k}.start_local`), tz, true);
    const end = localToUtc(raw(input, `${k}.end_local`), tz, false);
    if ("error" in start) errors[`${k}.start_local`] = start.error;
    if ("error" in end) errors[`${k}.end_local`] = end.error;
    if (!("value" in start)) placeholder.add(`${k}.start_local`);
    if (!("value" in end)) placeholder.add(`${k}.end_local`);
    stops.push({
      id: (v[`${k}.id`] as string | null | undefined) ?? null,
      stop_type: (v[`${k}.stop_type`] as StopType | undefined) ?? "pickup",
      place_id: placeId ?? "",
      appointment_start: "value" in start ? (start.value ?? "") : "",
      appointment_end: "value" in end ? end.value : null,
      fcfs: raw(input, `${k}.fcfs`) === "1",
      reference: (v[`${k}.reference`] as string | null | undefined) ?? null,
      notes: (v[`${k}.notes`] as string | null | undefined) ?? null,
    });
  }

  const chargeRows: number[] = [];
  const charges: ChargeInput[] = [];
  for (const n of rowIndexes(input, "charges")) {
    const k = `charges.${n}`;
    const amount = raw(input, `${k}.amount`);
    if (amount === "" && raw(input, `${k}.description`) === "") continue; // a blank row
    if (chargeRows.length > MAX_CHARGES) break; // one over is enough to say there are too many
    const v = parseEach(
      input,
      {
        [`${k}.id`]: { kind: "uuid" },
        [`${k}.kind`]: { kind: "enum", values: CHARGE_KINDS.map((c) => c.value), required: true },
        [`${k}.description`]: { kind: "text", max: TEXT_LIMITS.description },
      },
      errors,
    );
    if (!Object.hasOwn(v, `${k}.description`)) placeholder.add(`${k}.description`);
    const cents = amount === "" ? null : parseDollarsToCents(amount);
    if (amount === "") errors[`${k}.amount`] = "required";
    else if (cents === null) errors[`${k}.amount`] = "invalid_money";
    if (cents === null) placeholder.add(`${k}.amount`);
    chargeRows.push(n);
    charges.push({
      id: (v[`${k}.id`] as string | null | undefined) ?? null,
      kind: (v[`${k}.kind`] as ChargeKind | undefined) ?? "misc",
      amount_cents: cents ?? 0,
      description: (v[`${k}.description`] as string | null | undefined) ?? null,
    });
  }

  const value: LoadInput = {
    customer_id: (b.customer_id as string | null | undefined) ?? "",
    customer_ref: (b.customer_ref as string | null | undefined) ?? null,
    load_type: (b.load_type as LoadType | null | undefined) ?? "spot",
    dispatcher_member_id: (b.dispatcher_member_id as string | null | undefined) ?? null,
    sales_rep_member_id: (b.sales_rep_member_id as string | null | undefined) ?? null,
    driver_id: (b.driver_id as string | null | undefined) ?? null,
    co_driver_id: (b.co_driver_id as string | null | undefined) ?? null,
    truck_id: (b.truck_id as string | null | undefined) ?? null,
    trailer_id: (b.trailer_id as string | null | undefined) ?? null,
    commodity: (b.commodity as string | null | undefined) ?? null,
    weight_lb: (b.weight_lb as number | null | undefined) ?? null,
    loaded_mi: (b.loaded_mi as number | null | undefined) ?? null,
    empty_mi: (b.empty_mi as number | null | undefined) ?? null,
    notes: (b.notes as string | null | undefined) ?? null,
    stops,
    charges,
  };

  // The shape checks, mapped back to the posted names. A field that already has
  // an error, or whose value is a placeholder, is not judged again.
  for (const [key, code] of Object.entries(validateLoadInput(value))) {
    if (key === "stops" && code !== "too_many_stops" && !everyTypeRead) continue;
    const m = /^(stops|charges)\.(\d+)\.(\w+)$/.exec(key);
    let name = key;
    if (m) {
      const posted = (m[1] === "stops" ? stopRows : chargeRows)[Number(m[2])];
      name = `${m[1]}.${posted}.${m[1] === "stops" ? (FORM_FIELD[m[3]] ?? m[3]) : m[3]}`;
    }
    if (placeholder.has(name) || Object.hasOwn(errors, name)) continue;
    errors[name] = code;
  }
  return Object.keys(errors).length > 0 ? { ok: false, fieldErrors: errors } : { ok: true, value };
}
