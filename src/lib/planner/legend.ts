// The Planner's legend (colleague point 6): the ten driver statuses in the
// spec's order, with the tone each one is drawn in (driver-status.ts). The
// load bars use the same tones (LOAD_STATUSES), so one legend explains both
// the row chips and the bars; delivered loads are drawn muted. Pure.
import type { StatusTone } from "@/components/ui/status-dot";
import { DRIVER_BOARD_STATUSES } from "./driver-status";

export type LegendItem = { tone: StatusTone | "muted"; label: string };

/** "Available", "Booked", … "Home time"; Delivered is the muted bar. */
export function plannerLegend(): LegendItem[] {
  return DRIVER_BOARD_STATUSES.map((s) => ({ tone: s.value === "delivered" ? "muted" : s.tone, label: s.label }));
}
