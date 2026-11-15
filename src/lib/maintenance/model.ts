// Labels, tabs and limits of the maintenance module (Phase 8). Pure: client
// components, the seed and the e2e import it.
import type { AssetType, RepairKind, RepairStatus, RepairUrgency } from "@/types/database";

export const REPAIR_STATUSES: readonly { value: RepairStatus; label: string }[] = [
  { value: "reported", label: "Reported" },
  { value: "scheduled", label: "Scheduled" },
  { value: "in_service", label: "In service" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export const REPAIR_KINDS: readonly { value: RepairKind; label: string }[] = [
  { value: "repair", label: "Repair" },
  { value: "preventive", label: "Preventive" },
  { value: "inspection", label: "Inspection" },
  { value: "tires", label: "Tires" },
  { value: "other", label: "Other" },
];

export const REPAIR_URGENCIES: readonly { value: RepairUrgency; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "urgent", label: "Urgent" },
];

const label = <T extends string>(list: readonly { value: T; label: string }[], v: T): string => list.find((x) => x.value === v)?.label ?? v;
export const repairStatusLabel = (s: RepairStatus): string => label(REPAIR_STATUSES, s);
export const repairKindLabel = (k: RepairKind): string => label(REPAIR_KINDS, k);
export const repairUrgencyLabel = (u: RepairUrgency): string => label(REPAIR_URGENCIES, u);

export const isRepairKind = (v: unknown): v is RepairKind => typeof v === "string" && REPAIR_KINDS.some((k) => k.value === v);
export const isRepairUrgency = (v: unknown): v is RepairUrgency => typeof v === "string" && REPAIR_URGENCIES.some((k) => k.value === v);
export const isUnitType = (v: unknown): v is AssetType => v === "truck" || v === "trailer";

/** "Truck 1031", "Trailer 27721". */
export const unitLabel = (type: AssetType, unitNumber: string): string => `${type === "truck" ? "Truck" : "Trailer"} ${unitNumber}`;

/** The Maintenance screen's tabs: the open repair orders first, then by end state, then all. */
export const MAINTENANCE_TABS = [
  { key: "open", label: "Open" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
] as const;
export type MaintenanceTab = (typeof MAINTENANCE_TABS)[number]["key"];
export const DEFAULT_MAINTENANCE_TAB: MaintenanceTab = "open";
export const isMaintenanceTab = (v: unknown): v is MaintenanceTab => typeof v === "string" && MAINTENANCE_TABS.some((t) => t.key === v);

/** The states each tab lists. */
export const TAB_STATUSES: Record<MaintenanceTab, readonly RepairStatus[]> = {
  open: ["reported", "scheduled", "in_service"],
  completed: ["completed"],
  cancelled: ["cancelled"],
  all: ["reported", "scheduled", "in_service", "completed", "cancelled"],
};

/** repair_orders columns. */
export const MAX_PROBLEM = 500;
export const MAX_REPORTED_BY = 100;
export const MAX_VENDOR = 200;
export const MAX_VENDOR_INVOICE = 100;
export const MAX_REPAIR_NOTES = 2000;
/** A step back's or a cancellation's note (repair_order_events.note). */
export const MAX_REPAIR_NOTE = 500;
/** One cost at most $1,000,000,000.00 (the table's check). */
export const MAX_COST_CENTS = 100_000_000_000;
/** An odometer reading at most 9,999,999.9 miles (numeric(10,1)). */
export const MAX_ODOMETER_MI = 9_999_999.9;
/** Rows per page on the Maintenance screen. */
export const MAINTENANCE_PAGE_SIZE = 50;
/** The unit card's window of completed work and its sum: the last 12 months. */
export const UNIT_COST_MONTHS = 12;
/** Completed repair orders the unit card lists. */
export const UNIT_RECENT_COMPLETED = 5;
