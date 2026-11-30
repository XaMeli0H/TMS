// Truck seats (migration 0042): a team truck holds a primary driver and a
// co-driver. A co seat is filled only while the primary seat is open; the
// database raises the same code (assign_equipment). Pure: client components import it.
import type { Seat } from "@/types/database";

export const SEATS: readonly Seat[] = ["primary", "co"];
export const isSeat = (v: unknown): v is Seat => v === "primary" || v === "co";
/** "primary" → "Driver", "co" → "Co-driver". */
export const seatLabel = (s: Seat): string => (s === "primary" ? "Driver" : "Co-driver");

/** Why the seat cannot be filled now, or null when it can. */
export function seatRefusal(input: { seat: Seat; primaryOpen: boolean }): "seat_primary_required" | null {
  return input.seat === "co" && !input.primaryOpen ? "seat_primary_required" : null;
}
