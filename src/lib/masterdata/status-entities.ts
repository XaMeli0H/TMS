// The lists whose Status cell is a menu (Group 2, A2): for each, the module that guards the change, the
// table, the statuses and the list's tabs. Pure (no server-only import); the action is src/lib/actions/record-status.ts.
import { CUSTOMER_LIST } from "@/lib/customers/list";
import { CUSTOMER_STATUSES, CUSTOMERS_TABLE } from "@/lib/customers/model";
import { DRIVER_LIST } from "@/lib/drivers/list";
import { DRIVER_STATUSES, DRIVERS_TABLE } from "@/lib/drivers/model";
import type { ModuleKey } from "@/lib/rights/modules";
import { TRAILER_LIST } from "@/lib/trailers/list";
import { TRAILER_STATUSES, TRAILERS_TABLE } from "@/lib/trailers/model";
import { TRUCK_LIST } from "@/lib/trucks/list";
import { TRUCK_STATUSES, TRUCKS_TABLE } from "@/lib/trucks/model";
import { tabHolds } from "./form";
import type { ListSpec, StatusOption } from "./list";
import type { EntityTable } from "./types";

export type StatusEntity = "drivers" | "trucks" | "trailers" | "customers";

export interface StatusEntityConfig {
  module: ModuleKey;
  table: EntityTable;
  statuses: readonly StatusOption[];
  spec: ListSpec;
  path: string;
  /** Singular and plural, for messages. */
  noun: [string, string];
}

export const STATUS_ENTITIES: Record<StatusEntity, StatusEntityConfig> = {
  drivers: { module: "drivers", table: DRIVERS_TABLE, statuses: DRIVER_STATUSES, spec: DRIVER_LIST, path: "/drivers", noun: ["driver", "drivers"] },
  trucks: { module: "trucks", table: TRUCKS_TABLE, statuses: TRUCK_STATUSES, spec: TRUCK_LIST, path: "/trucks", noun: ["truck", "trucks"] },
  trailers: { module: "trailers", table: TRAILERS_TABLE, statuses: TRAILER_STATUSES, spec: TRAILER_LIST, path: "/trailers", noun: ["trailer", "trailers"] },
  customers: { module: "customers", table: CUSTOMERS_TABLE, statuses: CUSTOMER_STATUSES, spec: CUSTOMER_LIST, path: "/customers", noun: ["customer", "customers"] },
};

export const isStatusEntity = (v: unknown): v is StatusEntity => typeof v === "string" && Object.hasOwn(STATUS_ENTITIES, v);

/** The live tab named for the row's status (the one with a rule), else the first live tab that holds it. */
export function holdingTab(spec: ListSpec, row: Record<string, unknown>): string | null {
  const live = Object.entries(spec.tabs).filter(([, t]) => !t.archived && tabHolds(t, row));
  const specific = live.find(([, t]) => t.eq || t.in || t.isNull);
  return (specific ?? live[0])?.[0] ?? null;
}

export interface BulkStatusResult {
  changed: number;
  skipped: { id: string; label: string; reason: string }[];
}

const SKIPPED_SHOWN = 5;

/** The line after a bulk status change: "4 trucks set to Inactive. Not changed: Truck 038 (on load 1234)". */
export function bulkStatusText(noun: [string, string], statusLabel: string, r: BulkStatusResult): string {
  const head = `${r.changed} ${r.changed === 1 ? noun[0] : noun[1]} set to ${statusLabel}`;
  if (r.skipped.length === 0) return head;
  const shown = r.skipped.slice(0, SKIPPED_SHOWN).map((s) => `${s.label} (${s.reason})`);
  const more = r.skipped.length - shown.length;
  return `${head}. Not changed: ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
