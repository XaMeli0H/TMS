// Safety (Phase 7): the kinds of dated papers, the accident's choices and the
// two tables' descriptions. Pure: imported by client forms and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { EntityTable } from "@/lib/masterdata/types";
import type {
  AccidentPreventable,
  AccidentSeverity,
  AccidentStatus,
  ComplianceItemKind,
  ComplianceOwnerType,
  DriverComplianceKind,
  SafetyCrewOptionRow,
  ExpirationKind,
  UnitComplianceKind,
} from "@/types/database";

/** Whose paper it is, in the order the filters list them. */
export const OWNER_TYPES = [
  { value: "driver", label: "Drivers" },
  { value: "truck", label: "Trucks" },
  { value: "trailer", label: "Trailers" },
] as const satisfies readonly { value: ComplianceOwnerType; label: string }[];

export const isOwnerType = (v: unknown): v is ComplianceOwnerType => OWNER_TYPES.some((o) => o.value === v);

/** The kinds a compliance item of a driver may have (migration 0012 compliance_items_kind). */
export const DRIVER_ITEM_KINDS: readonly DriverComplianceKind[] = ["mvr", "drug_test", "clearinghouse_query", "annual_review", "other"];
/** The kinds a compliance item of a truck or trailer may have. */
export const UNIT_ITEM_KINDS: readonly UnitComplianceKind[] = ["insurance", "ifta_decal", "irp_cab_card", "permit", "other"];

/** Every kind of the expirations list in words: master data's papers first, then the items'. */
export const KIND_LABELS: Record<ExpirationKind, string> = {
  cdl: "CDL",
  medical_card: "Medical card",
  annual_inspection: "Annual inspection",
  registration: "Registration",
  mvr: "MVR",
  drug_test: "Drug test",
  clearinghouse_query: "Clearinghouse query",
  annual_review: "Annual review",
  insurance: "Insurance",
  ifta_decal: "IFTA decal",
  irp_cab_card: "IRP cab card",
  permit: "Permit",
  other: "Other",
};

/** The kinds of the expirations list's filter, in KIND_LABELS order. */
export const EXPIRATION_KINDS = Object.keys(KIND_LABELS) as ExpirationKind[];

/** The kinds an item of this owner type may have. */
export function itemKindsFor(owner: ComplianceOwnerType): readonly ComplianceItemKind[] {
  return owner === "driver" ? DRIVER_ITEM_KINDS : UNIT_ITEM_KINDS;
}

/** "MVR", "IFTA decal"; an `other` paper is its title ("Hazmat permit"), "Other" without one. */
export function paperName(kind: string, title?: string | null): string {
  if (kind === "other" && title) return title;
  return Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind as ExpirationKind] : kind.replace(/_/g, " ");
}

/**
 * The paper's name inside a sentence, as the load card writes CDL and medical
 * card: "MVR", "drug test", "IFTA decal", "insurance"; an `other` paper's title as typed.
 */
export function paperInSentence(kind: string, title?: string | null): string {
  if (kind === "other" && title) return title;
  const name = paperName(kind, title);
  const first = name.split(" ")[0];
  return first.length > 1 && first === first.toUpperCase() ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

/** "Driver", "Truck", "Trailer". */
/** The Safety forms' pickers from safety_crew_options' rows (already in order): one list per owner type. */
export function crewOptionsFrom(rows: readonly SafetyCrewOptionRow[]): Record<"drivers" | "trucks" | "trailers", { value: string; label: string }[]> {
  const out = { drivers: [] as { value: string; label: string }[], trucks: [] as { value: string; label: string }[], trailers: [] as { value: string; label: string }[] };
  const list = { driver: out.drivers, truck: out.trucks, trailer: out.trailers } as const;
  for (const r of rows) if (Object.hasOwn(list, r.owner_type)) list[r.owner_type].push({ value: r.id, label: r.label });
  return out;
}

export const ownerTypeWord = (t: ComplianceOwnerType) => (t === "driver" ? "Driver" : t === "truck" ? "Truck" : "Trailer");

/** "Ray Okafor", "Truck 1031", "Trailer 5310": who a paper belongs to, in words. */
export function ownerLabel(t: ComplianceOwnerType, name: string): string {
  return t === "driver" ? name : `${ownerTypeWord(t)} ${name}`;
}

/** The card a paper's owner is on: /drivers?id=…, /trucks?id=…, /trailers?id=…. */
export function ownerHref(t: ComplianceOwnerType, id: string): string {
  return `/${t}s?id=${encodeURIComponent(id)}`;
}

export const COMPLIANCE_ITEMS_TABLE: EntityTable = {
  table: "compliance_items",
  entityType: "compliance_item",
  constraints: {
    compliance_items_kind_active_key: "kind",
    compliance_items_kind: "kind",
    compliance_items_title: "title",
    compliance_items_title_check: "title",
    compliance_items_note_check: "note",
  },
};

/** Field labels, shared by the form and the change history. */
export const COMPLIANCE_FIELDS = {
  kind: { label: "Paper" },
  title: { label: "Name" },
  expires_on: { label: "Expires" },
  note: { label: "Note" },
} as const;

// ── Accidents ──

export const ACCIDENT_STATUSES = [
  { value: "open", label: "Open", tone: "warn" },
  { value: "waiting_police_report", label: "Waiting on police report", tone: "blue" },
  { value: "waiting_insurance", label: "Waiting on insurance", tone: "teal" },
  { value: "in_repair", label: "In repair", tone: "ok" },
  { value: "closed", label: "Closed", tone: "idle" },
] as const satisfies readonly StatusOption<AccidentStatus>[];

/** The statuses of a case that is not closed, in flow order. */
export const OPEN_ACCIDENT_STATUSES = ["open", "waiting_police_report", "waiting_insurance", "in_repair"] as const;
export type OpenAccidentStatus = (typeof OPEN_ACCIDENT_STATUSES)[number];

export function isOpenAccidentStatus(v: unknown): v is OpenAccidentStatus {
  return typeof v === "string" && (OPEN_ACCIDENT_STATUSES as readonly string[]).includes(v);
}

export const ACCIDENT_SEVERITIES = [
  { value: "minor", label: "Minor" },
  { value: "major", label: "Major" },
] as const satisfies readonly { value: AccidentSeverity; label: string }[];

export const ACCIDENT_PREVENTABLE = [
  { value: "undetermined", label: "Undetermined" },
  { value: "yes", label: "Preventable" },
  { value: "no", label: "Not preventable" },
] as const satisfies readonly { value: AccidentPreventable; label: string }[];

export const severityText = (v: string) => ACCIDENT_SEVERITIES.find((o) => o.value === v)?.label ?? v;
export const preventableText = (v: string) => ACCIDENT_PREVENTABLE.find((o) => o.value === v)?.label ?? v;

export const ACCIDENTS_TABLE: EntityTable = {
  table: "accidents",
  entityType: "accident",
  constraints: {
    accidents_driver_fk: "driver_id",
    accidents_truck_fk: "truck_id",
    accidents_trailer_fk: "trailer_id",
    accidents_load_fk: "load_number",
    accidents_state_check: "state",
    accidents_city_check: "city",
    accidents_description_check: "description",
  },
};

/** Field labels, shared by the form, the card and the change history. */
export const ACCIDENT_FIELDS = {
  occurred_at: { label: "Date and time" },
  driver_id: { label: "Driver", ref: "driver" },
  truck_id: { label: "Truck", ref: "truck" },
  trailer_id: { label: "Trailer", ref: "trailer" },
  load_id: { label: "Load" },
  city: { label: "City" },
  state: { label: "State" },
  description: { label: "What happened" },
  severity: { label: "Severity", options: ACCIDENT_SEVERITIES },
  dot_recordable: { label: "DOT recordable" },
  injuries: { label: "Injuries", number: true },
  fatalities: { label: "Fatalities", number: true },
  tow_away: { label: "Tow-away" },
  citation_issued: { label: "Driver cited" },
  preventable: { label: "Preventable", options: ACCIDENT_PREVENTABLE },
  damage_estimate_cents: { label: "Damage estimate" },
  // Moved only by Change status, Close and Reopen (their own audit actions).
  status: { label: "Status", hidden: true },
  status_changed_at: { label: "Status changed", hidden: true },
  closed_at: { label: "Closed", hidden: true },
  closing_note: { label: "Closing note" },
  notes: { label: "Notes" },
} as const;
