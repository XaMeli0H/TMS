// The Safety forms' server-side schemas (Phase 7): a compliance item, an
// accident, an accident's closing. Every field gets a normalised value or one
// error code (errorMessage() turns codes into text). Pure.
import { parseDollarsToCents } from "@/lib/format/money";
import { plausibleDateError } from "@/lib/format/date-range";
import { todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { parseForm, type FieldSpec } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import type { ComplianceItemKind, ComplianceOwnerType } from "@/types/database";
import { ACCIDENT_PREVENTABLE, ACCIDENT_SEVERITIES, DRIVER_ITEM_KINDS, isOwnerType, itemKindsFor, UNIT_ITEM_KINDS } from "./model";

type Input = FormData | Record<string, string>;

function raw(input: Input, key: string): string {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v : "";
}

// ── Compliance items ──

/** The owner as the form posts it: "driver:<uuid>", "truck:<uuid>", "trailer:<uuid>". */
export function ownerValue(type: ComplianceOwnerType, id: string): string {
  return `${type}:${id}`;
}

/** The owner of an `owner` value, or null when it is not one. */
export function parseOwnerValue(v: string): { type: ComplianceOwnerType; id: string } | null {
  const i = v.indexOf(":");
  if (i < 0) return null;
  const type = v.slice(0, i);
  const id = v.slice(i + 1).toLowerCase();
  return isOwnerType(type) && isUuid(id) ? { type, id } : null;
}

export const COMPLIANCE_FORM_SCHEMA = {
  title: { kind: "text", max: 60 },
  expires_on: { kind: "date", required: true },
  note: { kind: "text", max: 500 },
} satisfies Record<string, FieldSpec>;

export type ComplianceValue = {
  owner_type: ComplianceOwnerType;
  owner_id: string;
  kind: ComplianceItemKind;
  title: string | null;
  expires_on: string;
  note: string | null;
};

/**
 * Parses the compliance item form: `owner` (see ownerValue), `kind` (one of
 * the owner type's kinds: `invalid_choice` otherwise), `title` (required for
 * `other`, dropped for every other kind), `expires_on` (a plausible expiry
 * for the room's `today`: src/lib/format/date-range.ts), `note`.
 */
export function parseComplianceForm(input: Input, today: string): { ok: true; value: ComplianceValue } | { ok: false; fieldErrors: Record<string, string> } {
  const r = parseForm(input, COMPLIANCE_FORM_SCHEMA);
  const errors: Record<string, string> = r.ok ? {} : { ...r.fieldErrors };
  if (r.ok) {
    const range = plausibleDateError(r.value.expires_on as string, "expiry", today);
    if (range) errors.expires_on = range;
  }
  const ownerRaw = raw(input, "owner").trim();
  const owner = ownerRaw === "" ? null : parseOwnerValue(ownerRaw);
  if (!owner) errors.owner = ownerRaw === "" ? "required" : "invalid_choice";
  const kind = raw(input, "kind").trim();
  if (kind === "") errors.kind = "required";
  else if (owner && !(itemKindsFor(owner.type) as readonly string[]).includes(kind)) errors.kind = "invalid_choice";
  else if (!owner && !([...DRIVER_ITEM_KINDS, ...UNIT_ITEM_KINDS] as readonly string[]).includes(kind)) errors.kind = "invalid_choice";
  const title = r.ok ? (r.value.title as string | null) : null;
  if (kind === "other" && !errors.title && title === null) errors.title = "required";
  if (Object.keys(errors).length > 0 || !r.ok || !owner) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: {
      owner_type: owner.type,
      owner_id: owner.id,
      kind: kind as ComplianceItemKind,
      title: kind === "other" ? title : null,
      expires_on: r.value.expires_on as string,
      note: r.value.note as string | null,
    },
  };
}

// ── Accidents ──

export const ACCIDENT_FORM_SCHEMA = {
  driver_id: { kind: "uuid" },
  truck_id: { kind: "uuid" },
  trailer_id: { kind: "uuid" },
  load_number: { kind: "text", max: 30 },
  city: { kind: "text", max: 100 },
  state: { kind: "state" },
  description: { kind: "text", required: true, max: 2000 },
  severity: { kind: "enum", values: ACCIDENT_SEVERITIES.map((o) => o.value), required: true },
  dot_recordable: { kind: "bool" },
  injuries: { kind: "int", min: 0, max: 99 },
  fatalities: { kind: "int", min: 0, max: 99 },
  tow_away: { kind: "bool" },
  citation_issued: { kind: "bool" },
  preventable: { kind: "enum", values: ACCIDENT_PREVENTABLE.map((o) => o.value), required: true },
  notes: { kind: "text", max: 2000 },
} satisfies Record<string, FieldSpec>;

/** The largest damage estimate the form takes: $1,000,000,000.00 (the column allows the same). */
export const MAX_DAMAGE_CENTS = 100_000_000_000;

export type AccidentValue = {
  occurred_at: string;
  driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  /** The load's number as typed (upper-cased); the action finds the load in the room. */
  load_number: string | null;
  city: string | null;
  state: string | null;
  description: string;
  severity: string;
  dot_recordable: boolean;
  injuries: number;
  fatalities: number;
  tow_away: boolean;
  citation_issued: boolean;
  preventable: string;
  damage_estimate_cents: number | null;
  notes: string | null;
};

/**
 * Parses the accident form. `occurred_at` is a `datetime-local` value read in
 * the room's zone `tz` (a time the clocks skip is `nonexistent_time`) and may
 * not be later than `now` nor before 1950 (a plausible "happened" day:
 * src/lib/format/date-range.ts); `damage_estimate` is dollars (`invalid_money`).
 * Empty injuries and fatalities are 0.
 */
export function parseAccidentForm(input: Input, tz: string, now: Date = new Date()): { ok: true; value: AccidentValue } | { ok: false; fieldErrors: Record<string, string> } {
  const r = parseForm(input, ACCIDENT_FORM_SCHEMA);
  const errors: Record<string, string> = r.ok ? {} : { ...r.fieldErrors };

  const at = raw(input, "occurred_at").trim();
  let occurredAt: string | null = null;
  if (at === "") errors.occurred_at = "required";
  else {
    occurredAt = zonedTimeToUtc(at, tz);
    if (occurredAt === null) errors.occurred_at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? "nonexistent_time" : "invalid_date";
    else if (Date.parse(occurredAt) > now.getTime()) errors.occurred_at = "time_in_future";
    else {
      const range = plausibleDateError(at.slice(0, 10), "happened", todayIn(tz, now));
      if (range) errors.occurred_at = range;
    }
  }

  const damage = raw(input, "damage_estimate").trim();
  let damageCents: number | null = null;
  if (damage !== "") {
    damageCents = parseDollarsToCents(damage);
    if (damageCents === null || damageCents > MAX_DAMAGE_CENTS) errors.damage_estimate = "invalid_money";
  }

  if (Object.keys(errors).length > 0 || !r.ok || occurredAt === null) return { ok: false, fieldErrors: errors };
  const v = r.value;
  const loadNumber = typeof v.load_number === "string" ? v.load_number.toUpperCase() : null;
  return {
    ok: true,
    value: {
      occurred_at: occurredAt,
      driver_id: v.driver_id as string | null,
      truck_id: v.truck_id as string | null,
      trailer_id: v.trailer_id as string | null,
      load_number: loadNumber,
      city: v.city as string | null,
      state: v.state as string | null,
      description: v.description as string,
      severity: v.severity as string,
      dot_recordable: v.dot_recordable as boolean,
      injuries: (v.injuries as number | null) ?? 0,
      fatalities: (v.fatalities as number | null) ?? 0,
      tow_away: v.tow_away as boolean,
      citation_issued: v.citation_issued as boolean,
      preventable: v.preventable as string,
      damage_estimate_cents: damageCents,
      notes: v.notes as string | null,
    },
  };
}

/**
 * The closing note: required (the design closes an accident "with a note";
 * blank is `closing_note_required`), trimmed, at most 2,000 characters. The
 * database refuses a close without one as well (migration 0025,
 * accidents_require_closing_note).
 */
export function parseClosingNote(input: Input): { ok: true; note: string } | { ok: false; fieldErrors: Record<string, string> } {
  const note = raw(input, "closing_note").trim();
  if (note === "") return { ok: false, fieldErrors: { closing_note: "closing_note_required" } };
  if (note.length > 2000) return { ok: false, fieldErrors: { closing_note: "too_long" } };
  return { ok: true, note };
}
