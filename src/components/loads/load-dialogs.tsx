import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import type { ComboOption } from "@/components/ui/combobox";
import type { OrgSessionContext } from "@/lib/auth/session";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { accountingSwitchedOff, actualMilesEditable, cardOffers, machineLoad, statusLabel, stepZone, zoneLabel, type CardRights } from "@/lib/loads/card";
import { activeFirst, driverOption, unitOption } from "@/lib/loads/pickers";
import { getLoadDetail, getLoadFormOptions } from "@/lib/loads/queries";
import { stepReference } from "@/lib/loads/status-machine";
import type { LoadDetail } from "@/lib/loads/types";
import { errorMessage } from "@/lib/errors/messages";
import { ASSIGN_DRIVER_PARAM, dialogParamsToDrop, LOAD_DIALOG_PARAMS, loadHref } from "@/lib/loads/urls";
import { isUuid } from "@/lib/shell/choices";
import { withParams } from "@/lib/shell/params";
import { crewFromTruck } from "@/lib/dispatchers/defaults";
import { ActualMilesDialog } from "./actual-miles-dialog";
import { AssignDialog } from "./assign-dialog";
import { CancelDialog } from "./cancel-dialog";
import { DialogNotice } from "./dialog-notice";
import { LoadFormDialog } from "./load-form-dialog";
import { StatusDialog, type StatusDialogProps } from "./status-dialog";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The card dialogs, in the order one wins when the URL names several. */
const CARD_DIALOGS = ["status", "cancel", "assign", "actual"] as const;
type CardDialog = (typeof CARD_DIALOGS)[number];

/** `href` (a path with a query, every dialog closed) with one more parameter. */
function withOneParam(href: string, key: string, value: string): string {
  const u = new URL(href, "https://tms.internal");
  u.searchParams.set(key, value);
  return `${u.pathname}?${u.searchParams.toString()}`;
}

/**
 * What a card dialog says instead of opening for a member who may use it but
 * whose load cannot take it now (QA ops, OPS-8: never silent); null when it opens.
 */
export function cardDialogRefusal(which: "cancel" | "assign", l: Pick<LoadDetail["load"], "status" | "billing_status">, offers: Pick<ReturnType<typeof cardOffers>, "cancel" | "assign">): string | null {
  if (which === "cancel") {
    if (offers.cancel) return null;
    return l.status === "cancelled" ? "This load is already cancelled." : "A delivered load can't be cancelled.";
  }
  if (offers.assign) return null;
  return l.status === "cancelled" ? "This load is cancelled. Its crew can no longer be changed." : "This load is billed. Its crew can't be changed until its billing status is reset.";
}

/** The status dialog's plain props for `detail` (pure; nothing depends on the time of the render). */
export function statusDialogProps(detail: LoadDetail, can: CardRights, roomTz: string, hrefs: { closeHref: string; returnTo: string }): StatusDialogProps {
  const offers = cardOffers(detail, can);
  const l = detail.load;
  const step = offers.next;
  const zone = step ? stepZone(detail, step, roomTz) : roomTz;
  return {
    loadId: l.id,
    updatedAt: l.updated_at,
    ...hrefs,
    assignCrewHref: offers.assignCrew ? withOneParam(hrefs.closeHref, "assign", "1") : null,
    next: step ? { label: step.label, zone, zoneLabel: zoneLabel(zone), latest: stepReference(machineLoad(detail)), blocked: offers.nextBlocked } : null,
    routeBroken: can.edit && offers.routeBroken,
    back: offers.back ? statusLabel(offers.back) : null,
    backRefusal: offers.backRefusal,
    accountingOff: can.accountingOff ?? false,
    billing: offers.billing.length > 0 ? { current: l.billing_status, options: offers.billing, podAccepted: l.pod_state === "accepted" } : null,
  };
}

/**
 * The assign dialog's current crew: the load's driver and units as the pickers list them (with
 * a status that is not active), also when they are no longer in the lists.
 */
function currentCrew(
  detail: LoadDetail,
  lists: { drivers: ComboOption[]; coDrivers: ComboOption[]; trucks: ComboOption[]; trailers: ComboOption[] },
): { driver: ComboOption | null; coDriver: ComboOption | null; truck: ComboOption | null; trailer: ComboOption | null } {
  const l = detail.load;
  const listed = (list: ComboOption[], id: string) => list.find((o) => o.value === id);
  return {
    driver: l.driver_id ? (listed(lists.drivers, l.driver_id) ?? { value: l.driver_id, label: l.driver_name ?? "Driver", detail: l.driver_number ?? undefined }) : null,
    coDriver: l.co_driver_id ? (listed(lists.coDrivers, l.co_driver_id) ?? { value: l.co_driver_id, label: l.co_driver_name ?? "Driver" }) : null,
    truck: l.truck_id ? (listed(lists.trucks, l.truck_id) ?? { value: l.truck_id, label: l.truck_unit ?? "Truck" }) : null,
    trailer: l.trailer_id ? (listed(lists.trailers, l.trailer_id) ?? { value: l.trailer_id, label: l.trailer_unit ?? "Trailer" }) : null,
  };
}

/**
 * The create or edit dialog (`new=1`, `edit=<id>`: LoadFormDialog), else the
 * card dialog the URL names (`status`, `cancel` or `assign` = 1, beside
 * `id`), for the active room only; nothing otherwise. A dialog the member has
 * no right to, or that the load's state cannot take, renders nothing (never an
 * error). Reads happen only for an open dialog the member may use; the
 * crew pickers' lists only for the assign dialog.
 *
 * returnTo is the current URL; the actions strip the dialog keys on success,
 * so the same dialogs work on /loads and on /live.
 */
export async function LoadDialogs(p: { session: OrgSessionContext; pathname: string; searchParams: SearchParams }): Promise<ReactNode> {
  const { session, pathname, searchParams } = p;
  // `new` wins over `edit`; the other is dropped from the URL (OPS-8).
  const drop = dialogParamsToDrop(searchParams);
  if (drop) redirect(withParams(pathname, searchParams, drop));
  // ── Task 7 slot: the create and edit dialog (`?new=1`, `?edit=<id>`) renders here. ──
  // It checks loads edit itself and renders nothing for a load that cannot be edited; it wins over
  // the card dialogs when the URL names several. Closing removes every dialog parameter.
  const form = await LoadFormDialog({
    session,
    searchParams,
    returnTo: withParams(pathname, searchParams, {}),
    closeHref: loadHref(pathname, searchParams, Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null]))),
  });
  if (form) return form;
  // ── end Task 7 slot ──

  const which: CardDialog | undefined = CARD_DIALOGS.find((k) => first(searchParams[k]) === "1");
  const id = first(searchParams.id);
  if (!which || !hasModuleAccess(session, "loads", "view")) return null;
  const can: CardRights = { edit: hasModuleAccess(session, "loads", "edit"), bill: hasModuleAccess(session, "accounting", "edit"), accountingOff: accountingSwitchedOff(session) };
  if (which === "status" ? !can.edit && !can.bill : !can.edit) return null;
  // Closing removes every dialog parameter, so a URL naming several never reveals the next one.
  const closeHref = loadHref(pathname, searchParams, Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])));
  // A card dialog without a load (no `id`) says so; an `id` that names no load of this room has the card's own "not found" (OPS-8).
  if (id === undefined || id === "") return <DialogNotice title="Load not found" text={errorMessage("load_not_found")} closeHref={closeHref} />;
  if (!isUuid(id)) return null;

  const organizationId = session.organization.id;
  const detail = await getLoadDetail(organizationId, id);
  if (!detail) return null;
  const offers = cardOffers(detail, can);
  const l = detail.load;
  const returnTo = withParams(pathname, searchParams, {});

  if (which === "status") {
    // Accounting alone has nothing here before delivery.
    if (!can.edit && offers.billing.length === 0) return null;
    return <StatusDialog key={l.id} {...statusDialogProps(detail, can, session.timezone, { closeHref, returnTo })} />;
  }
  if (which === "cancel") {
    const refused = cardDialogRefusal("cancel", l, offers);
    if (refused) return <DialogNotice title={`Cancel load ${l.load_number}`} text={refused} closeHref={closeHref} />;
    return <CancelDialog key={l.id} loadId={l.id} loadNumber={l.load_number} updatedAt={l.updated_at} closeHref={closeHref} returnTo={returnTo} />;
  }
  if (which === "actual") {
    // 0044: the typed actual miles; never on imported history or a cancelled load (guard_load_row refuses those).
    if (!actualMilesEditable(l)) return null;
    return <ActualMilesDialog key={l.id} loadId={l.id} loadNumber={l.load_number} updatedAt={l.updated_at} loaded={l.actual_loaded_mi ?? null} empty={l.actual_empty_mi ?? null} closeHref={closeHref} returnTo={returnTo} />;
  }
  const refused = cardDialogRefusal("assign", l, offers);
  if (refused) return <DialogNotice title={`Crew of load ${l.load_number}`} text={refused} closeHref={closeHref} />;
  // The load itself is not "another load" its crew is on (fix wave D).
  const options = await getLoadFormOptions(organizationId, l.id);
  // The load's own crew stays choosable whatever its papers say now (an unchanged crew is never judged).
  const drivers = activeFirst(options.drivers).map((d) => {
    // 0042: the co-driver a team truck brings along (the other seat of the driver's truck).
    const t = d.truck_id ? options.trucks.find((x) => x.id === d.truck_id) : undefined;
    const seats = { primary_driver_id: t?.primary_driver_id ?? null, co_driver_id: t?.co_driver_id ?? null };
    return { option: driverOption(d, l.driver_id), truck_id: d.truck_id, trailer_id: d.trailer_id, co_driver_id: crewFromTruck({ driverId: d.id, coDriverId: null }, seats).coDriverId };
  });
  const coDrivers = activeFirst(options.drivers).map((d) => driverOption(d, l.co_driver_id));
  const trucks = activeFirst(options.trucks).map((t) => unitOption(t, l.truck_id, "truck"));
  const trailers = activeFirst(options.trailers).map((t) => unitOption(t, l.trailer_id, "trailer"));
  // The Planner's "Assign here": only a driver the picker itself offers as choosable (anything else is ignored).
  const wanted = first(searchParams[ASSIGN_DRIVER_PARAM]);
  const preselectedDriverId = isUuid(wanted) ? (drivers.find((d) => d.option.value.toLowerCase() === wanted.toLowerCase() && !d.option.blocked)?.option.value ?? null) : null;
  return (
    <AssignDialog
      key={`${l.id}:${preselectedDriverId ?? ""}`}
      loadId={l.id}
      loadNumber={l.load_number}
      updatedAt={l.updated_at}
      closeHref={closeHref}
      returnTo={returnTo}
      drivers={drivers}
      trucks={trucks}
      trailers={trailers}
      coDrivers={coDrivers}
      current={currentCrew(detail, { drivers: drivers.map((d) => d.option), coDrivers, trucks, trailers })}
      preselectedDriverId={preselectedDriverId}
    />
  );
}
