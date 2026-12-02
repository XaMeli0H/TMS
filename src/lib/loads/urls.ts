// Load URLs (Phase 3's /live imports these unchanged). The card is `?id=`;
// `notice` (LOAD_NOTICE_PARAM) carries a note after an action;
// its dialogs add new, edit, status, cancel, assign or actual (the typed actual miles, 0044) (and assign_driver, the
// assign dialog's preselected driver: the Planner board's "Assign here"). Pure.
import { safeNextPath } from "@/lib/auth/safe-next";
import { withParams } from "@/lib/shell/params";

export const LOAD_DIALOG_PARAMS = ["new", "copy", "edit", "status", "cancel", "assign", "assign_driver", "actual"] as const;

/** The assign dialog's preselected driver (`?assign=1&assign_driver=<driver id>`), checked against the dialog's own driver list. */
export const ASSIGN_DRIVER_PARAM = "assign_driver" satisfies (typeof LOAD_DIALOG_PARAMS)[number];

/** The trip panel (0046): `/loads?trip=<trip id>`; the load card's `id` gives way to it. */
export const TRIP_PARAM = "trip";
export const tripPanelHref = (tripId: string) => `/loads?${TRIP_PARAM}=${tripId}`;

/** A one-line note the card shows after an action (`?notice=`); closing the card or opening a dialog drops it. */
export const LOAD_NOTICE_PARAM = "notice";
export const LOAD_NOTICES = {
  rate_con_not_attached: "Load saved. The rate confirmation was not attached",
  trip_crew_not_copied: "Load saved. The crew was not copied to the trip's other loads",
  trip_miles_not_updated: "Load saved. The trip's miles were not updated",
} as const;
export type LoadNotice = keyof typeof LOAD_NOTICES;

/** The card's note for `?notice=`, or null for none or an unknown one. */
export function loadNoticeText(v: string | string[] | undefined): string | null {
  const one = Array.isArray(v) ? v[0] : v;
  return one !== undefined && Object.hasOwn(LOAD_NOTICES, one) ? LOAD_NOTICES[one as LoadNotice] : null;
}

/** `pathname` with the current params changed by `patch` (null removes a key); closing a dialog keeps `id`. */
export function loadHref(pathname: string, params: Record<string, string | string[] | undefined>, patch: Record<string, string | null>): string {
  return withParams(pathname, params, patch);
}

/**
 * Where a load action goes on success: the page it was posted from
 * (`returnTo`, user input, through safeNextPath with /loads as the fallback),
 * every dialog closed and the load open.
 */
export function afterActionHref(returnTo: unknown, loadId: string, notice?: LoadNotice): string {
  const u = new URL(safeNextPath(returnTo, "/loads"), "https://tms.internal");
  for (const k of LOAD_DIALOG_PARAMS) u.searchParams.delete(k);
  u.searchParams.delete(LOAD_NOTICE_PARAM);
  u.searchParams.set("id", loadId);
  if (notice) u.searchParams.set(LOAD_NOTICE_PARAM, notice);
  return `${u.pathname}?${u.searchParams.toString()}`;
}

/**
 * The parameters a load URL must lose before it renders (QA ops, OPS-8):
 * `edit` beside `new=1` (the create dialog wins); null when there is nothing
 * to drop. An empty `edit` is no edit and is left alone.
 */
export function dialogParamsToDrop(params: Record<string, string | string[] | undefined>): Record<string, null> | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return one(params.new) === "1" && (one(params.edit) ?? "") !== "" ? { edit: null } : null;
}
