// Load URLs (Phase 3's /live imports these unchanged). The card is `?id=`;
// its dialogs add new, edit, status, cancel or assign (and assign_driver, the
// assign dialog's preselected driver: the Planner board's "Assign here"). Pure.
import { safeNextPath } from "@/lib/auth/safe-next";
import { withParams } from "@/lib/shell/params";

export const LOAD_DIALOG_PARAMS = ["new", "edit", "status", "cancel", "assign", "assign_driver"] as const;

/** The assign dialog's preselected driver (`?assign=1&assign_driver=<driver id>`), checked against the dialog's own driver list. */
export const ASSIGN_DRIVER_PARAM = "assign_driver" satisfies (typeof LOAD_DIALOG_PARAMS)[number];

/** `pathname` with the current params changed by `patch` (null removes a key); closing a dialog keeps `id`. */
export function loadHref(pathname: string, params: Record<string, string | string[] | undefined>, patch: Record<string, string | null>): string {
  return withParams(pathname, params, patch);
}

/**
 * Where a load action goes on success: the page it was posted from
 * (`returnTo`, user input, through safeNextPath with /loads as the fallback),
 * every dialog closed and the load open.
 */
export function afterActionHref(returnTo: unknown, loadId: string): string {
  const u = new URL(safeNextPath(returnTo, "/loads"), "https://tms.internal");
  for (const k of LOAD_DIALOG_PARAMS) u.searchParams.delete(k);
  u.searchParams.set("id", loadId);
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
