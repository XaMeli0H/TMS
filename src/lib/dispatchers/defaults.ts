// The load form's crew and dispatcher defaults (spec §4), and the crew's one-line label.

/** A chosen dispatcher stays; otherwise the driver's dispatcher (fleet_manager_member_id), if any. */
export function defaultDispatcher(current: string | null, driver: { fleet_manager_member_id?: string | null } | null): string | null {
  return current ?? driver?.fleet_manager_member_id ?? null;
}

/**
 * Fills only the empty crew fields from the truck's seats: the driver from its
 * primary seat, the co-driver from the seat the driver does not sit in. A
 * driver who is not on the truck takes no co-driver from it.
 */
export function crewFromTruck(
  current: { driverId: string | null; coDriverId: string | null },
  truck: { primary_driver_id: string | null; co_driver_id: string | null },
): { driverId: string | null; coDriverId: string | null } {
  const seats = [truck.primary_driver_id, truck.co_driver_id].filter((x): x is string => !!x);
  const driverId = current.driverId ?? truck.primary_driver_id ?? null;
  const onTruck = driverId !== null && seats.includes(driverId);
  const coDriverId = current.coDriverId ?? (onTruck ? (seats.find((id) => id !== driverId) ?? null) : null);
  return { driverId, coDriverId };
}

/** "Lee / Ortiz" for a team, "Lee" alone, "" for no crew. */
export function crewLabel(driverName: string | null, coDriverName: string | null): string {
  return [driverName, coDriverName].filter((x): x is string => !!x && x.trim() !== "").join(" / ");
}
