// Which load a truck is on (final review B-I2). One rule, stated here and in
// SQL in live_truck_list (migration 0009, the `al` join); the two must agree:
//
//   1. Only loads in assigned … at_receiver count (booked, delivered and
//      cancelled loads are not the truck's load: a truck with only those is free).
//   2. A load in transit (en_route_to_shipper … at_receiver) comes before an
//      assigned (planned) one: planning the next load never takes the truck
//      away from the load it is hauling.
//   3. Then the earliest first pickup (appointment_start of the first pickup
//      stop by sequence); a load without one comes last.
//   4. Then the smaller load id (uuid order, which is the order of its
//      lowercase text) — a stable key. Never updated_at: it is the optimistic
//      lock column and changes on every edit.
//
// Users: the simulator (which truck drives which load), the world loader, the
// sync's clock matching. The live map's marker follows the view's choice.
// Which loads wait for the truck (no estimate, "After …") is not this rule:
// see queuedBehind in load-estimate.ts (R-4: a load under way never waits).

import type { LoadStatus } from "@/types/database";

/** After assigned, before delivered: the truck is under way with this load. */
export const IN_TRANSIT_STATUSES = ["en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"] as const satisfies readonly LoadStatus[];

export interface TruckLoadCandidate {
  /** The load id; absent in hand-built simulator worlds, where the input order then breaks ties. */
  id?: string;
  status: LoadStatus;
  /** appointment_start of the load's first pickup stop (by sequence), or null. */
  firstPickupAt?: string | null;
}

const TRANSIT: ReadonlySet<string> = new Set(IN_TRANSIT_STATUSES);

/** 0 in transit, 1 planned, null: not the truck's load at all. */
function rank(status: LoadStatus): 0 | 1 | null {
  if (TRANSIT.has(status)) return 0;
  return status === "assigned" ? 1 : null;
}

/** Whether the load is under way (en_route_to_shipper … at_receiver). */
export function isInTransit(status: LoadStatus): boolean {
  return TRANSIT.has(status);
}

/** Whether the load can be a truck's load (assigned … at_receiver). */
export function isTruckLoadCandidate(l: { status: LoadStatus }): boolean {
  return rank(l.status) !== null;
}

function pickupMs(l: TruckLoadCandidate): number {
  const t = typeof l.firstPickupAt === "string" ? Date.parse(l.firstPickupAt) : Number.NaN;
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/** The rule as a comparator: negative when `a` is the truck's load before `b`. Candidates only. */
export function compareTruckLoads(a: TruckLoadCandidate, b: TruckLoadCandidate): number {
  const ra = rank(a.status) ?? 2;
  const rb = rank(b.status) ?? 2;
  if (ra !== rb) return ra - rb;
  const pa = pickupMs(a);
  const pb = pickupMs(b);
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ia = a.id ?? "";
  const ib = b.id ?? "";
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** The truck's load among `loads` (all of one truck), or null when none is under way or planned. */
export function truckLoadOf<T extends TruckLoadCandidate>(loads: readonly T[]): T | null {
  let best: T | null = null;
  for (const l of loads) {
    if (!isTruckLoadCandidate(l)) continue;
    if (best === null || compareTruckLoads(l, best) < 0) best = l;
  }
  return best;
}

/** Every truck's load: truckId → its load by the rule. Loads without a truck are skipped. */
export function truckLoads<T extends TruckLoadCandidate & { truckId: string | null }>(loads: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const l of loads) {
    if (l.truckId === null || !isTruckLoadCandidate(l)) continue;
    const prev = out.get(l.truckId);
    if (prev === undefined || compareTruckLoads(l, prev) < 0) out.set(l.truckId, l);
  }
  return out;
}
