// The sentences of a record's "Changes" feed (src/components/masterdata/audit-feed.tsx),
// built from audit rows. Pure. Every function here is total: a payload of any
// shape (a row written by an older version, by hand, or malformed) gives a
// plain line, never a throw, so one bad row cannot break a record's panel.
// Field names and actions are shown in plain English for every entity: a
// label map where one exists, a humanised name otherwise — never a raw column
// such as dispatcher_member_id, never a bare verb such as "Advance".
// Stored strings (actions, field keys, kinds) are only ever looked up as own
// properties or Map keys, so a row whose action is "__proto__" or
// "constructor" is a plain line too; every line is cut at LINE_MAX characters.
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";

/**
 * Field labels, enum value labels, (`ref`) the kind of record an id field
 * points at, and (`hidden`) a key an update row must never speak about.
 */
export type FieldLabels = Record<string, { label: string; options?: readonly { value: string; label: string }[]; ref?: RefKind; hidden?: boolean }>;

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
  loaded_mi: { label: "Loaded miles" },
  empty_mi: { label: "Empty miles" },
  loaded_mi_estimated: { label: "Loaded miles estimate" },
  empty_mi_estimated: { label: "Empty miles estimate" },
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

/** "needs_repair" → "Needs repair"; a column name without its id or unit suffix: "dispatcher_member_id" → "Dispatcher", "odometer_mi" → "Odometer miles". */
export function humanizeField(key: string): string {
  const t = key
    .replace(/_member_id$|_id$/, "")
    .replace(/_mi$/, "_miles")
    .replace(/_(cents|lb)$/, "")
    .replace(/[_.]+/g, " ")
    .trim();
  return capitalize(t || key);
}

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

/** A scalar for a sentence, or null when the value cannot be shown as one. */
function scalar(v: unknown): string | null {
  if (v === null || v === undefined) return "none";
  if (typeof v === "string") return v === "" ? "none" : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null;
}

/** An option's label, a resolved id, or null when the value cannot be named. */
function valueName(f: FieldLabels[string], v: unknown, names: RefNames): string | null {
  if (v === null || v === undefined) return "none";
  if (f.options) {
    const o = f.options.find((x) => x.value === v);
    return o ? o.label : scalar(v);
  }
  if (f.ref) return typeof v === "string" ? (names.get(`${f.ref}:${v}`) ?? null) : null;
  return null;
}

/**
 * Sentences of one update: enum and reference fields with old and new value
 * ("Changed status from Active to Needs repair"), other fields by name
 * ("Changed odometer, notes"). Any shape is accepted: an entry that is not
 * `{ from, to }` or a value that cannot be named is listed by name only; a
 * payload that is not an object gives one plain line.
 */
export function changeLines(changes: unknown, fields: FieldLabels = {}, names: RefNames = new Map()): string[] {
  if (!isObject(changes)) return ["Changed details"];
  const lines: string[] = [];
  const plain: string[] = [];
  for (const [key, c] of Object.entries(changes)) {
    const f = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (f?.hidden) continue;
    const label = f?.label ?? humanizeField(key);
    if (f && (f.options || f.ref) && isObject(c) && "from" in c && "to" in c) {
      const from = valueName(f, c.from, names);
      const to = valueName(f, c.to, names);
      if (from !== null && to !== null) {
        lines.push(`Changed ${inSentence(label)} from ${from} to ${to}`);
        continue;
      }
    }
    plain.push(inSentence(label));
  }
  if (plain.length) lines.push(`Changed ${plain.join(", ")}`);
  return lines.length ? lines.map(clip) : ["Changed details"];
}

const statusName = (v: unknown) => LOAD_STATUSES.find((s) => s.value === v)?.label ?? scalar(v) ?? "unknown";
const billingName = (v: unknown) => BILLING_STATUSES.find((s) => s.value === v)?.label ?? scalar(v) ?? "unknown";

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
  ["member.activated", "Activated"],
  ["member.deactivated", "Deactivated"],
  ["member.link_issued", "Issued a new sign-in link"],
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
      return typeof p.load_number === "string" && p.load_number ? [`Created load ${p.load_number}`] : ["Created"];
    case "update":
      return changeLines(p.changes, fields, names);
    case "member.updated":
      return isObject(p.after) ? changeLines(p.after, fields, names) : ["Changed details"];
    case "advance":
      return [`Moved from ${statusName(p.from)} to ${statusName(p.to)}`];
    case "step_back":
      return [`Stepped back from ${statusName(p.from)} to ${statusName(p.to)}`, ...noteLine(p)];
    case "cancel":
      return [`Cancelled (was ${statusName(p.from)})`, ...noteLine(p)];
    case "billing_status":
      return [`Changed billing status from ${billingName(p.from)} to ${billingName(p.to)}`, ...noteLine(p)];
    case "assign":
      return [`Assigned ${crewPart("driver", p.driver_id, names)}, ${crewPart("truck", p.truck_id, names)}, ${crewPart("trailer", p.trailer_id, names)}`];
    case "equipment_assigned":
    case "equipment_released": {
      const kind = p.asset_type === "trailer" ? "trailer" : p.asset_type === "truck" ? "truck" : "unit";
      const unit = typeof p.unit_number === "string" && p.unit_number ? ` ${p.unit_number}` : "";
      const verb = action === "equipment_assigned" ? "Assigned" : "Released";
      const taken = action === "equipment_assigned" && typeof p.took_over_from === "string" ? " (taken over from another driver)" : "";
      return [`${verb} ${kind}${unit}${taken}`];
    }
    default:
      return [ACTION_LINES.get(action) ?? humanizeAction(action)];
  }
}
