// Loads (spec 5.6 "Грузы"): statuses, billing statuses, types, charge kinds
// and limits. Pure: imported by client forms, the simulator and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { BillingStatus, ChargeKind, LoadStatus, LoadType } from "@/types/database";

/** Where the load physically is, in the order of spec 5.6. */
export const LOAD_STATUSES = [
  { value: "booked", label: "Booked", tone: "idle" },
  // The same tones as the Planner's driver statuses (colleague point 6, driver-status.ts): one scheme everywhere.
  { value: "assigned", label: "Assigned", tone: "blue" },
  { value: "en_route_to_shipper", label: "En route to shipper", tone: "violet" },
  { value: "at_shipper", label: "At shipper", tone: "warn" },
  { value: "loaded", label: "Loaded", tone: "orange" },
  { value: "en_route_to_receiver", label: "En route to receiver", tone: "teal" },
  { value: "at_receiver", label: "At receiver", tone: "pink" },
  { value: "delivered", label: "Delivered", tone: "ok" },
  { value: "cancelled", label: "Cancelled", tone: "idle" },
] as const satisfies readonly StatusOption<LoadStatus>[];

/** A truck is busy with a load in these statuses (spec 10а.5: assigned … at_receiver). */
export const ACTIVE_STATUSES: readonly LoadStatus[] = ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"];

/** What is happening with the money (spec 5.6), in order. */
export const BILLING_STATUSES = [
  { value: "not_ready", label: "Not ready", tone: "idle" },
  { value: "missing_paperwork", label: "Missing paperwork", tone: "warn" },
  { value: "ready_to_bill", label: "Ready to bill", tone: "blue" },
  { value: "billed", label: "Billed", tone: "teal" },
  { value: "paid", label: "Paid", tone: "ok" },
] as const satisfies readonly StatusOption<BillingStatus>[];

export const LOAD_TYPES = [
  { value: "spot", label: "Spot" },
  { value: "contract", label: "Contract" },
  { value: "dedicated", label: "Dedicated" },
  { value: "internal", label: "Internal" },
] as const satisfies readonly { value: LoadType; label: string }[];

export const CHARGE_KINDS = [
  { value: "linehaul", label: "Linehaul" },
  { value: "fuel_surcharge", label: "Fuel surcharge" },
  { value: "detention", label: "Detention" },
  { value: "lumper", label: "Lumper" },
  { value: "storage", label: "Storage" },
  { value: "layover", label: "Layover" },
  { value: "tonu", label: "TONU" },
  { value: "extra_stop", label: "Extra stop" },
  { value: "extra_mileage", label: "Extra mileage" },
  { value: "tarping", label: "Tarping" },
  { value: "driver_assist", label: "Driver assist" },
  { value: "permit", label: "Permit" },
  { value: "misc", label: "Misc" },
] as const satisfies readonly { value: ChargeKind; label: string }[];

export const MAX_STOPS = 20;
export const MAX_CHARGES = 20;

type Units = { truck_id: string | null; trailer_id: string | null };

/** The truck and trailer for a load: what was chosen, else the driver's current units (per field). */
export function defaultEquipment(driver: Units | null, chosen: Units): Units {
  return {
    truck_id: chosen.truck_id ?? driver?.truck_id ?? null,
    trailer_id: chosen.trailer_id ?? driver?.trailer_id ?? null,
  };
}

/** A member who is no longer active, as the pickers, the loads filter and the Reports rows name them. */
export function inactiveMemberLabel(name: string | null): string {
  const n = name?.trim();
  return n ? `${n} · inactive` : "Inactive member";
}
