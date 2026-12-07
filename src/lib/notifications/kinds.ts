// Notification kinds (spec B, "Rules and who gets them"). Pure: imported by the
// rules, the store, the bell and Profile › Notifications.
import type { ModuleKey } from "@/lib/rights/modules";

export type NotificationKind =
  | "appointment_soon"
  | "late_risk"
  | "rate_con_missing"
  | "pod_missing"
  | "papers_complete"
  | "pending_charge_added"
  | "pending_charge_waiting"
  | "driver_available"
  | "file_expiring";

/** The modules a notice can belong to; the table's `module` check lists the same four. */
export type NotificationModule = Extract<ModuleKey, "loads" | "dispatch" | "accounting" | "safety">;

export type KindDef = {
  /** The module a member needs at "view" to see a notice of this kind; file expiry uses the item's own module. */
  module: NotificationModule;
  label: string;
  /** "now": the action that causes it writes it at once (the sweep repairs a miss); "sweep": found by the minute sweep. */
  sent: "now" | "sweep";
  /** Goes to the load's dispatcher (every `dispatch` edit member when the load has none). */
  toDispatcher: boolean;
};

export const NOTIFICATION_KINDS: Record<NotificationKind, KindDef> = {
  appointment_soon: { module: "loads", label: "Appointment soon", sent: "sweep", toDispatcher: true },
  late_risk: { module: "loads", label: "Late risk", sent: "sweep", toDispatcher: true },
  rate_con_missing: { module: "loads", label: "Rate confirmation missing", sent: "sweep", toDispatcher: true },
  pod_missing: { module: "accounting", label: "POD missing", sent: "sweep", toDispatcher: false },
  papers_complete: { module: "accounting", label: "All papers in", sent: "now", toDispatcher: false },
  pending_charge_added: { module: "accounting", label: "Pending charge added", sent: "now", toDispatcher: true },
  pending_charge_waiting: { module: "accounting", label: "Pending charge waiting", sent: "sweep", toDispatcher: true },
  driver_available: { module: "dispatch", label: "Driver available", sent: "sweep", toDispatcher: true },
  file_expiring: { module: "safety", label: "File expiring", sent: "sweep", toDispatcher: false },
};

export const NOTIFICATION_KIND_KEYS = Object.keys(NOTIFICATION_KINDS) as NotificationKind[];

export function isNotificationKind(v: unknown): v is NotificationKind {
  return typeof v === "string" && Object.hasOwn(NOTIFICATION_KINDS, v);
}
