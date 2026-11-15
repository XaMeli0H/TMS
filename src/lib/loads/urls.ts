// Load URLs (Phase 3's /live imports these unchanged). The card is `?id=`;
// its dialogs add new, edit, status, cancel or assign. Pure.
import { safeNextPath } from "@/lib/auth/safe-next";
import { withParams } from "@/lib/shell/params";

export const LOAD_DIALOG_PARAMS = ["new", "edit", "status", "cancel", "assign"] as const;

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
