// The driver's status on the Planner row (colleague point 6): computed from
// the facts of the view driver_board_state (migration 0051), in this order:
// home time, out of service (the truck), the current load's step, delivered
// today, available. One map from status to tone serves the row chip, the bars
// and the legend. Pure.
import { formatDate, todayIn } from "@/lib/format/datetime";
import { BLOCKING_UNIT_STATUSES } from "@/lib/loads/assign-rules";
import type { StatusTone } from "@/components/ui/status-dot";
import type { DriverBoardStateRow, LoadStatus } from "@/types/database";

export type DriverBoardState = Omit<DriverBoardStateRow, "organization_id">;

export type DriverBoardStatus =
  | "available"
  | "booked"
  | "dispatched"
  | "at_pickup"
  | "loaded"
  | "in_transit"
  | "at_delivery"
  | "delivered"
  | "out_of_service"
  | "home_time";

/** The ten statuses in the spec's (and the legend's) order. Delivered is drawn muted. */
export const DRIVER_BOARD_STATUSES: readonly { value: DriverBoardStatus; label: string; tone: StatusTone }[] = [
  { value: "available", label: "Available", tone: "ok" },
  { value: "booked", label: "Booked", tone: "blue" },
  { value: "dispatched", label: "Dispatched", tone: "violet" },
  { value: "at_pickup", label: "At pickup", tone: "warn" },
  { value: "loaded", label: "Loaded", tone: "orange" },
  { value: "in_transit", label: "In transit", tone: "teal" },
  { value: "at_delivery", label: "At delivery", tone: "pink" },
  { value: "delivered", label: "Delivered", tone: "ok" },
  { value: "out_of_service", label: "Out of service", tone: "bad" },
  { value: "home_time", label: "Home time", tone: "idle" },
];

/** The board name of each load step a driver can be on. */
export const STEP_STATUS: Partial<Record<LoadStatus, DriverBoardStatus>> = {
  assigned: "booked",
  en_route_to_shipper: "dispatched",
  at_shipper: "at_pickup",
  loaded: "loaded",
  en_route_to_receiver: "in_transit",
  at_receiver: "at_delivery",
};

export function driverBoardStatusInfo(s: DriverBoardStatus): { value: DriverBoardStatus; label: string; tone: StatusTone } {
  return DRIVER_BOARD_STATUSES.find((x) => x.value === s)!;
}

/** The status of the row on `today` ("YYYY-MM-DD" in `tz`, the room's zone). */
export function driverBoardStatus(s: DriverBoardState, today: string, tz: string): DriverBoardStatus {
  if (s.home_starts_on && s.home_ends_on && s.home_starts_on <= today && today <= s.home_ends_on) return "home_time";
  if (s.truck_in_repair || (typeof s.truck_status === "string" && BLOCKING_UNIT_STATUSES.truck[s.truck_status])) return "out_of_service";
  const step = s.current_load_status ? STEP_STATUS[s.current_load_status] : undefined;
  if (step) return step;
  if (s.last_delivered_at && todayIn(tz, new Date(s.last_delivered_at)) === today) return "delivered";
  return "available";
}

const DAY_MS = 86_400_000;

/** "Joliet, IL · 12 min", "Joliet, IL · 3 h", the date when older than a day; "No location" without a label. */
export function locationText(s: Pick<DriverBoardState, "location_label" | "located_at">, now: Date, tz: string): string {
  const label = s.location_label?.trim();
  if (!label) return "No location";
  if (!s.located_at) return label;
  const t = Date.parse(s.located_at);
  if (Number.isNaN(t)) return label;
  const age = Math.max(0, now.getTime() - t);
  if (age >= DAY_MS) return `${label} · ${formatDate(s.located_at, tz)}`;
  const min = Math.floor(age / 60_000);
  return `${label} · ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`}`;
}
