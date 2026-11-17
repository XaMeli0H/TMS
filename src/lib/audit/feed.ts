// The sentences of a record's "Changes" feed (src/components/masterdata/audit-feed.tsx),
// built from audit rows. Pure. Every function here is total: a payload of any
// shape (a row written by an older version, by hand, or malformed) gives a
// plain line, never a throw, so one bad row cannot break a record's panel.
// Field names and actions are shown in plain English for every entity: the
// entity's label map names its fields, and a key it does not know is only
// counted ("and 2 other fields") — never a raw column such as
// dispatcher_member_id, never stored text, never a bare verb such as "Advance".
// "Never stored text" holds for every line: a status or billing status is
// named only when it is a listed one ("unknown" otherwise), a load number only
// in the form the database issues (LOAD_NUMBER), a unit number only in the
// form the truck and trailer forms accept (UNIT_NUMBER), an action only
// through its fixed sentence or its humanised name (the database accepts only
// listed actions). The one exception is a note, always labelled "Note: …".
// Stored strings (actions, field keys, kinds) are only ever looked up as own
// properties or Map keys, so a row whose action is "__proto__" or
// "constructor" is a plain line too; every line is cut at LINE_MAX characters.
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";

/**
 * Field labels, enum value labels, (`ref`) the kind of record an id field
 * points at, and (`hidden`) a key an update row must never speak about.
 */
export type FieldLabels = Record<
  string,
  {
    label: string;
    options?: readonly { value: string; label: string }[];
    ref?: RefKind;
    hidden?: boolean;
    /** A plain number whose old and new value the line states ("Changed empty miles from 120 to 95"). */
    number?: true;
    /** A flag saying whether the named field holds the server's estimate: never named itself. */
    estimateOf?: string;
  }
>;

/** The longest line the feed shows; a longer one (an old free-text action, a long note) ends with "…". */
export const LINE_MAX = 300;

const clip = (line: string) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line);

/** Records whose ids the feed resolves to a name or unit number (the room's own rows only). */
export type RefKind = "driver" | "truck" | "trailer" | "customer";

/** Resolved names: `${kind}:${id}` → "Ana Ruiz" / "101". */
export type RefNames = Map<string, string>;

/** The load's fields as its form names them (the load card passes no labels of its own). */
export const LOAD_AUDIT_FIELDS: FieldLabels = {
  customer_id: { label: "Customer", ref: "customer" },
  customer_ref: { label: "Customer reference" },
  load_type: { label: "Load type", options: LOAD_TYPES },
  dispatcher_member_id: { label: "Dispatcher" },
  sales_rep_member_id: { label: "Sales rep" },
  driver_id: { label: "Driver", ref: "driver" },
  truck_id: { label: "Truck", ref: "truck" },
  trailer_id: { label: "Trailer", ref: "trailer" },
  commodity: { label: "Commodity" },
  weight_lb: { label: "Weight" },
  loaded_mi: { label: "Loaded miles", number: true },
  empty_mi: { label: "Empty miles", number: true },
  // The flags are told as what they mean (R-1): "Empty miles are now estimated".
  loaded_mi_estimated: { label: "Loaded miles", estimateOf: "loaded_mi" },
  empty_mi_estimated: { label: "Empty miles", estimateOf: "empty_mi" },
  notes: { label: "Notes" },
  stops: { label: "Stops" },
  charges: { label: "Charges" },
  // Recorded only by their own actions (advance, step_back, cancel, billing_status), whose
  // rights differ; an update row naming them (a loads editor without accounting could write
  // one) is not believed: these keys are skipped.
  status: { label: "Status", hidden: true },
  billing_status: { label: "Billing status", hidden: true },
};

/** A team member's row (Settings → Team) as its audit rows name the columns. */
const MEMBER_AUDIT_FIELDS: FieldLabels = {
  is_owner: { label: "Owner" },
  is_active: { label: "Status" },
  title: { label: "Title" },
  module_access: { label: "Rights" },
};

/** Labels an entity type brings when its panel passes none. */
const DEFAULT_AUDIT_FIELDS = new Map<string, FieldLabels>([
  ["load", LOAD_AUDIT_FIELDS],
  ["member", MEMBER_AUDIT_FIELDS],
]);

/** The labels of `entityType` when its panel passes none (empty for a type without a map). */
export function defaultAuditFields(entityType: string): FieldLabels {
  return DEFAULT_AUDIT_FIELDS.get(entityType) ?? {};
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** An action nobody labelled: its last dotted part, humanised ("member.link_issued" → "Link issued"). */
function humanizeAction(action: string): string {
  const last = action.split(".").filter(Boolean).at(-1) ?? action;
  return capitalize(last.replace(/_+/g, " ").trim() || "Changed");
}

/** A label inside a sentence: the first word lower-cased unless it is an acronym ("Status" → "status", "VIN" stays). */
function inSentence(label: string): string {
  const firstWord = label.split(" ")[0];
  return firstWord.length > 1 && firstWord === firstWord.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** An option's label, a resolved id, or null when the value cannot be named. */
function valueName(f: FieldLabels[string], v: unknown, names: RefNames): string | null {
  if (v === null || v === undefined) return "none";
  if (f.options) {
    // Only a known option is named: stored text never reads as a value.
    const o = f.options.find((x) => x.value === v);
    return o ? o.label : null;
  }
  if (f.ref) return typeof v === "string" ? (names.get(`${f.ref}:${v}`) ?? null) : null;
  if (f.number) {
    // Only a number (or a numeric column read back as digits) is printed, never other text.
    const n = typeof v === "number" ? v : typeof v === "string" && NUMERIC.test(v) ? Number(v) : NaN;
    return Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 1 }) : null;
  }
  return null;
}

const NUMERIC = /^-?\d{1,12}(\.\d{1,6})?$/;

const CREW_KEYS = ["driver_id", "truck_id", "trailer_id"] as const;

/** True when `changes` clears the driver, the truck and the trailer together (the fields name them as references). */
function clearsCrew(changes: Record<string, unknown>, fields: FieldLabels): boolean {
  return CREW_KEYS.every((k) => {
    const c = Object.hasOwn(changes, k) ? changes[k] : undefined;
    return Object.hasOwn(fields, k) && fields[k].ref !== undefined && isObject(c) && "to" in c && c.to === null;
  });
}

/**
 * Sentences of one update: enum and reference fields with old and new value
 * ("Changed status from Active to Needs repair"), other labelled fields by
 * name ("Changed odometer, notes"). Only fields of the entity's label map are
 * named (fix round 2, ruling 2): any other key of `changes` is counted, never
 * printed — "Changed notes and 2 other fields", "Changed 1 field" — so stored
 * text cannot pose as a sentence about a field. Hidden fields are skipped.
 * Any shape is accepted: an entry that is not `{ from, to }` or a value that
 * cannot be named is listed by name only; a payload that is not an object
 * gives one plain line.
 */
export function changeLines(changes: unknown, fields: FieldLabels = {}, names: RefNames = new Map()): string[] {
  if (!isObject(changes)) return ["Changed details"];
  // Driver, truck and trailer all cleared in one edit read as the assign dialog's removal (R-1).
  const crewCleared = clearsCrew(changes, fields);
  const lines: string[] = crewCleared ? ["Removed the crew"] : [];
  const plain: string[] = [];
  let other = 0;
  for (const [key, c] of Object.entries(changes)) {
    const f = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (!f) {
      other++;
      continue;
    }
    if (f.hidden) continue;
    if (crewCleared && (CREW_KEYS as readonly string[]).includes(key)) continue;
    const label = f.label;
    if (f.estimateOf !== undefined) {
      // A changed value speaks for itself; a flag alone says what it now means.
      if (Object.hasOwn(changes, f.estimateOf)) continue;
      const to = isObject(c) ? c.to : undefined;
      if (to === true) lines.push(`${label} are now estimated`);
      else if (to === false) lines.push(`${label} were entered by hand`);
      else other++;
      continue;
    }
    if ((f.options || f.ref || f.number) && isObject(c) && "from" in c && "to" in c) {
      const from = valueName(f, c.from, names);
      const to = valueName(f, c.to, names);
      if (from !== null && to !== null) {
        lines.push(`Changed ${inSentence(label)} from ${from} to ${to}`);
        continue;
      }
    }
    plain.push(inSentence(label));
  }
  const fieldsWord = (n: number, others: boolean) => `${n} ${others ? "other " : ""}field${n === 1 ? "" : "s"}`;
  if (plain.length) lines.push(`Changed ${plain.join(", ")}${other ? ` and ${fieldsWord(other, true)}` : ""}`);
  else if (other) lines.push(`Changed ${fieldsWord(other, lines.length > 0)}`);
  return lines.length ? lines.map(clip) : ["Changed details"];
}

// Only a listed value is named: stored text never reads as a status (review 3, Minor 1).
const statusName = (v: unknown) => LOAD_STATUSES.find((s) => s.value === v)?.label ?? "unknown";
const billingName = (v: unknown) => BILLING_STATUSES.find((s) => s.value === v)?.label ?? "unknown";

/** A load number as next_load_number issues it: YYMM, a dash, at least five digits ("2611-00007"). */
export const LOAD_NUMBER = /^\d{4}-\d{5,10}$/;

/** A unit number as the truck and trailer forms accept it (kind "code", at most 20 characters). */
export const UNIT_NUMBER = /^[A-Z0-9-]{1,20}$/;

/** "Note: …" when the payload carries a non-empty note. */
function noteLine(p: Record<string, unknown>): string[] {
  return typeof p.note === "string" && p.note.trim() !== "" ? [`Note: ${p.note.trim()}`] : [];
}

/** "driver Ana Ruiz" / "no trailer" / "a driver" (an id the reader cannot resolve). */
function crewPart(kind: RefKind, id: unknown, names: RefNames): string {
  if (id === null || id === undefined) return `no ${kind}`;
  const n = typeof id === "string" ? names.get(`${kind}:${id}`) : undefined;
  return n ? `${kind} ${n}` : `a ${kind}`;
}

const CREW: readonly RefKind[] = ["driver", "truck", "trailer"];
const present = (v: unknown) => v !== null && v !== undefined;

/**
 * An assign row (A1, addition 2): "Removed the crew" when all three are
 * cleared; when the crew before is known (`before`, written by assignLoad)
 * and some were cleared, what was removed and what is on the load now
 * ("Removed the trailer. Now on the load: driver Ana Ruiz, truck 101");
 * otherwise the assignment ("Assigned driver …, truck …, no trailer").
 */
function assignLine(p: Record<string, unknown>, names: RefNames): string {
  const now = (k: RefKind) => p[`${k}_id`];
  if (CREW.every((k) => !present(now(k)))) return "Removed the crew";
  const before = isObject(p.before) ? p.before : null;
  const removed = before ? CREW.filter((k) => present(before[`${k}_id`]) && !present(now(k))) : [];
  if (removed.length > 0) {
    const kept = CREW.filter((k) => present(now(k))).map((k) => crewPart(k, now(k), names));
    return `Removed ${removed.map((k) => `the ${k}`).join(" and ")}. Now on the load: ${kept.join(", ")}`;
  }
  return `Assigned ${CREW.map((k) => crewPart(k, now(k), names)).join(", ")}`;
}

/** The ids an audit row refers to that the feed may name: `${kind}:${id}` keys. */
export function refKeys(action: string, payload: unknown, fields: FieldLabels): string[] {
  if (!isObject(payload)) return [];
  const out: string[] = [];
  const add = (kind: RefKind, v: unknown) => {
    if (typeof v === "string" && v) out.push(`${kind}:${v}`);
  };
  if (action === "assign") {
    add("driver", payload.driver_id);
    add("truck", payload.truck_id);
    add("trailer", payload.trailer_id);
  }
  if (action === "update" && isObject(payload.changes)) {
    for (const [key, c] of Object.entries(payload.changes)) {
      const kind = Object.hasOwn(fields, key) ? fields[key].ref : undefined;
      if (kind && isObject(c)) {
        add(kind, c.from);
        add(kind, c.to);
      }
    }
  }
  return out;
}

/** Fixed sentences of actions without a payload worth reading (a Map: no inherited keys). */
const ACTION_LINES = new Map<string, string>([
  ["create", "Created"],
  ["archive", "Archived"],
  ["restore", "Restored"],
  ["member.invited", "Invited to the company"],
  // A room invitation accepted by an account that already existed (migration 0026, room_invitation_accept).
  ["member.joined", "Joined the company"],
  ["member.activated", "Activated"],
  ["member.deactivated", "Deactivated"],
  ["member.link_issued", "Issued a new sign-in link"],
  ["member.link_shown", "Issued a new sign-in link and showed it to a platform administrator"],
  ["organization.updated", "Changed company settings"],
  ["test", "Tested the connection"],
  ["sync", "Synced with the provider"],
]);

/**
 * The lines of one audit row. Never throws: an unknown action is humanised, a
 * payload of an unexpected shape falls back to the action's plain sentence.
 */
export function feedLines(e: { action: unknown; payload: unknown }, fields: FieldLabels = {}, names: RefNames = new Map()): string[] {
  return rowLines(e, fields, names).map(clip);
}

function rowLines(e: { action: unknown; payload: unknown }, fields: FieldLabels, names: RefNames): string[] {
  const action = typeof e.action === "string" && e.action !== "" ? e.action : "changed";
  const p = isObject(e.payload) ? e.payload : {};
  switch (action) {
    case "create":
      // A load's create row carries its number; one that is not an issued number is not printed.
      if (!Object.hasOwn(p, "load_number")) return ["Created"];
      return typeof p.load_number === "string" && LOAD_NUMBER.test(p.load_number) ? [`Created load ${p.load_number}`] : ["Created the load"];
    case "update": {
      // A load's charges put in another order (src/lib/audit/load-changes.ts): a flag beside `changes`.
      if (p.charges_reordered !== true) return changeLines(p.changes, fields, names);
      const empty = isObject(p.changes) && Object.keys(p.changes).length === 0;
      return empty ? ["Reordered the charges"] : [...changeLines(p.changes, fields, names), "Reordered the charges"];
    }
    case "member.updated":
      return isObject(p.after) ? changeLines(p.after, fields, names) : ["Changed details"];
    case "advance":
      return [`Moved from ${statusName(p.from)} to ${statusName(p.to)}`];
    case "step_back":
      return [`Stepped back from ${statusName(p.from)} to ${statusName(p.to)}`, ...noteLine(p)];
    case "cancel":
      return [`Cancelled (was ${statusName(p.from)})`, ...noteLine(p)];
    // An accident's close and reopen (src/lib/actions/safety.ts): past tense, like every other line (ACC-4).
    case "close":
      return ["Closed", ...noteLine(p)];
    case "reopen":
      return ["Reopened"];
    case "billing_status":
      return [`Changed billing status from ${billingName(p.from)} to ${billingName(p.to)}`, ...noteLine(p)];
    case "assign":
      return [assignLine(p, names)];
    case "equipment_assigned":
    case "equipment_released": {
      const kind = p.asset_type === "trailer" ? "trailer" : p.asset_type === "truck" ? "truck" : "unit";
      const unit = typeof p.unit_number === "string" && UNIT_NUMBER.test(p.unit_number) ? ` ${p.unit_number}` : "";
      const verb = action === "equipment_assigned" ? "Assigned" : "Released";
      const taken = action === "equipment_assigned" && typeof p.took_over_from === "string" ? " (taken over from another driver)" : "";
      return [`${verb} ${kind}${unit}${taken}`];
    }
    default:
      return [ACTION_LINES.get(action) ?? humanizeAction(action)];
  }
}
