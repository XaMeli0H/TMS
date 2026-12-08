// Who sees which hook and assign button on the truck and trailer cards, and which dialog a URL opens.
// Pure: the cards pass what the session allows. The guards mirror the server actions
// (hookTrailer and hookTrailerToDriver need trucks:edit), plus view of whatever fills the pickers.

type Param = string | string[] | undefined;
const first = (v: Param): string | undefined => (Array.isArray(v) ? v[0] : v);

export interface CardParams {
  hook?: Param;
  assign?: Param;
}

export interface TruckCardAccess {
  trucksEdit: boolean;
  trailersView: boolean;
  driversEdit: boolean;
}

export interface TruckCardHooks {
  /** Hook or change the trailer: trucks:edit, and trailers view for the picker. */
  canHook: boolean;
  /** Assign a driver to a seat (drivers:edit). */
  canAssignSeat: boolean;
  hookDialog: boolean;
  /** The seat of an open assign dialog, or null. */
  seat: "primary" | "co" | null;
}

export function truckCardHooks(access: TruckCardAccess, archived: boolean, params: CardParams): TruckCardHooks {
  const canHook = access.trucksEdit && access.trailersView && !archived;
  const canAssignSeat = access.driversEdit && !archived;
  const assign = first(params.assign);
  return {
    canHook,
    canAssignSeat,
    hookDialog: canHook && first(params.hook) === "trailer",
    seat: canAssignSeat && (assign === "driver" || assign === "co") ? (assign === "co" ? "co" : "primary") : null,
  };
}

export interface TrailerCardAccess {
  trucksEdit: boolean;
  driversView: boolean;
}

export interface TrailerCardHooks {
  /** Hook or change the truck: trucks:edit (hookTrailer). */
  canHook: boolean;
  /** Assign driver: trucks:edit (hookTrailerToDriver) and drivers view for the picker. */
  canAssignDriver: boolean;
  hookDialog: boolean;
  assignDialog: boolean;
}

export function trailerCardHooks(access: TrailerCardAccess, archived: boolean, params: CardParams): TrailerCardHooks {
  const canHook = access.trucksEdit && !archived;
  const canAssignDriver = access.trucksEdit && access.driversView && !archived;
  return {
    canHook,
    canAssignDriver,
    hookDialog: canHook && first(params.hook) === "truck",
    assignDialog: canAssignDriver && first(params.assign) === "driver",
  };
}
