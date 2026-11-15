// The Planner's legend (fix wave 1115, item 10a): what each bar tone means, in
// the loads list's own status names. A bar takes its status's tone from
// LOAD_STATUSES (board.ts); delivered loads are drawn muted. Booked loads have
// no driver and cancelled ones are not read, so neither is on the board. Pure.
import { LOAD_STATUSES } from "@/lib/loads/model";
import type { LoadStatus } from "@/types/database";
import type { BarTone } from "./board";

/** The statuses a board bar can have, in the loads list's order. */
const ON_BOARD: readonly LoadStatus[] = ["assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver", "delivered"];

export type LegendItem = { tone: BarTone | "muted"; label: string };

/** One entry per bar tone, in status order: "Assigned, en route to shipper", "At shipper", … "Delivered" (muted). */
export function plannerLegend(): LegendItem[] {
  const out: LegendItem[] = [];
  for (const value of ON_BOARD) {
    const s = LOAD_STATUSES.find((x) => x.value === value)!;
    const tone = value === "delivered" ? "muted" : s.tone;
    const same = out.find((i) => i.tone === tone);
    if (same) same.label = `${same.label}, ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)}`;
    else out.push({ tone, label: s.label });
  }
  return out;
}
