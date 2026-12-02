import { formatCents } from "@/lib/format/money";
import { moveInOrder, withNewStops } from "./plan";
import type { TripLoad, TripStop } from "./types";

/**
 * What the trip panel shows (0046, spec section G): the shared order with the
 * moves it allows, each load's gross, miles share and RPM, and the trip's RPM
 * line for the load card. Pure: the panel (a client component) imports it.
 */

export interface PanelStop extends TripStop {
  /** 1-based place in the shared order. */
  position: number;
  load_number: string;
  canUp: boolean;
  canDown: boolean;
}

/** The stops in the shared order (the stored one, with new stops placed as the next save will place them). */
export function panelStops(stops: readonly TripStop[], stored: readonly string[], loads: readonly Pick<TripLoad, "id" | "load_number">[]): PanelStop[] {
  const byId = new Map(stops.map((s) => [s.stop_id, s]));
  const numbers = new Map(loads.map((l) => [l.id, l.load_number]));
  const order = withNewStops(stored, stops);
  return order.map((id, i) => ({
    ...byId.get(id)!,
    position: i + 1,
    load_number: numbers.get(byId.get(id)!.load_id) ?? "",
    canUp: moveInOrder(stops, order, id, -1) !== null,
    canDown: moveInOrder(stops, order, id, 1) !== null,
  }));
}

export interface PanelLoad {
  id: string;
  load_number: string;
  frozen: boolean;
  grossCents: number;
  loadedMi: number | null;
  emptyMi: number | null;
  /** Rate basis (all charges but lumper) per loaded mile, whole cents; null without loaded miles. */
  rpmLoadedCents: number | null;
}

/** Each load of the trip with its own share of the trip's miles and its RPM. */
export function panelLoads(loads: readonly TripLoad[]): PanelLoad[] {
  return loads.map((l) => ({
    id: l.id,
    load_number: l.load_number,
    frozen: l.frozen,
    grossCents: l.total_cents,
    loadedMi: l.loaded_mi,
    emptyMi: l.empty_mi,
    rpmLoadedCents: l.loaded_mi !== null && l.loaded_mi > 0 ? Math.round(l.rate_basis_cents / l.loaded_mi) : null,
  }));
}

/** "Trip RPM $2.50 loaded · $2.27 all-mile"; null without the trip's loaded miles. */
export function tripRpmText(t: { rpmLoadedCents: number | null; rpmAllCents: number | null }): string | null {
  if (t.rpmLoadedCents === null) return null;
  return `Trip RPM ${formatCents(t.rpmLoadedCents)} loaded${t.rpmAllCents !== null ? ` · ${formatCents(t.rpmAllCents)} all-mile` : ""}`;
}
