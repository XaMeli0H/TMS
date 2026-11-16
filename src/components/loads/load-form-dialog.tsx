import type { ReactNode } from "react";
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { OrgSessionContext } from "@/lib/auth/session";
import { pickerEmpties } from "@/lib/loads/pickers";
import { getLoadDetail, getLoadFormOptions, getPickerStock, getPlacesById } from "@/lib/loads/queries";
import type { LoadDetail } from "@/lib/loads/types";
import { errorMessage } from "@/lib/errors/messages";
import { isUuid } from "@/lib/shell/choices";
import { DialogNotice } from "./dialog-notice";
import { LoadForm } from "./load-form";

/** One value of a search param (the first when repeated). */
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Whether a load can be opened for editing: not cancelled, and not billed or
 * paid (its money, stops and fields are frozen until accounting resets the
 * billing status). A delivered load that is not billed yet is editable.
 */
export function isLoadEditable(l: Pick<LoadDetail["load"], "status" | "billing_status">): boolean {
  return l.status !== "cancelled" && l.billing_status !== "billed" && l.billing_status !== "paid";
}

/** Why a load that exists cannot be opened for editing (isLoadEditable false). */
export function notEditableText(l: Pick<LoadDetail["load"], "status" | "billing_status">): string {
  return l.status === "cancelled" ? "This load is cancelled. It can no longer be edited." : "This load is billed. It can't be edited until its billing status is reset.";
}

/**
 * The server part of the load form (`?new=1`, `?edit=<uuid>`): reads the
 * options, the load and its places for the session's room only, and hands
 * plain data to the client LoadForm. Renders nothing without loads edit or
 * without either parameter. A malformed or unknown id (another room's, an
 * archived load) gets the same "Load not found" notice as `?id=`, and a load
 * that cannot be edited (isLoadEditable) says why (QA ops, OPS-8). `new`
 * wins when both parameters are present (LoadDialogs drops `edit` from the
 * URL); an empty `edit` is absent.
 */
export async function LoadFormDialog({
  session,
  searchParams,
  returnTo,
  closeHref,
}: {
  session: OrgSessionContext;
  searchParams: Record<string, string | string[] | undefined>;
  /** The current URL (afterActionHref strips the dialog keys and opens the saved load). */
  returnTo: string;
  /** The current URL without `new` and `edit`. */
  closeHref: string;
}): Promise<ReactNode> {
  if (!hasModuleAccess(session, "loads", "edit")) return null;
  // An empty `edit` (`?new=1&edit=`) is no edit at all.
  const edit = one(searchParams.edit) || undefined;
  const create = one(searchParams.new) === "1";
  if (edit === undefined && !create) return null;
  const organizationId = session.organization.id;

  let detail: LoadDetail | null = null;
  if (edit !== undefined && !create) {
    detail = isUuid(edit) ? await getLoadDetail(organizationId, edit) : null;
    if (!detail) return <DialogNotice title="Load not found" text={errorMessage("load_not_found")} closeHref={closeHref} />;
    if (!isLoadEditable(detail.load)) return <DialogNotice title={`Edit load ${detail.load.load_number}`} text={notEditableText(detail.load)} closeHref={closeHref} />;
  }
  const [options, places, stock] = await Promise.all([
    // On an edit a truck's last drop leaves out this load (saveLoad reads the same).
    getLoadFormOptions(organizationId, detail?.load.id ?? null),
    detail ? getPlacesById(organizationId, detail.stops.map((s) => s.place_id)) : Promise.resolve([]),
    // An empty room: the customer and place pickers say so instead of "No matches".
    getPickerStock(organizationId),
  ]);
  const empties = pickerEmpties({
    hasCustomers: stock.customers,
    hasPlaces: stock.places,
    canCreate: {
      customers: hasModuleAccess(session, "customers", "edit"),
      places: hasModuleAccess(session, "places", "edit"),
      drivers: hasModuleAccess(session, "drivers", "edit"),
      trucks: hasModuleAccess(session, "trucks", "edit"),
      trailers: hasModuleAccess(session, "trailers", "edit"),
    },
  });
  // The dispatcher of a new load: the signed-in user only as an active member of this room.
  const me = session.member?.id ?? null;
  const defaultDispatcherId = me !== null && options.members.some((m) => m.id === me) ? me : null;

  return (
    <LoadForm
      // A new dialog (another load, or new after edit) starts from its own data.
      key={detail?.load.id ?? "new"}
      options={options}
      detail={detail ? { ...detail, events: [] } : null}
      places={places}
      empties={empties}
      defaultDispatcherId={defaultDispatcherId}
      closeHref={closeHref}
      returnTo={returnTo}
    />
  );
}
