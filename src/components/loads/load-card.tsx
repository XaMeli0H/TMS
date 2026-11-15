import Link from "next/link";
import type { ReactNode } from "react";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors/messages";
import { formatMiles } from "@/lib/format/distance";
import { cardOffers } from "@/lib/loads/card";
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";
import type { LoadDetail } from "@/lib/loads/types";
import { LOAD_DIALOG_PARAMS, loadHref } from "@/lib/loads/urls";
import { withParams } from "@/lib/shell/params";
import type { LoadListRow, LoadStopView } from "@/types/database";
import { LoadCharges } from "./load-charges";
import { LoadCrew } from "./load-crew";
import { LoadHistory } from "./load-history";
import { LoadStops } from "./load-stops";

/**
 * What a later phase adds to the card (Phase 3, /live): a risk pill in the
 * header, an ETA line under each stop, hours-of-service tiles under the crew.
 * `stopExtra` runs here on the server and is never handed to a client component.
 */
export interface LoadCardSlots {
  headerExtra?: ReactNode;
  stopExtra?: (stop: LoadStopView) => ReactNode;
  crewExtra?: ReactNode;
}

type SearchParams = Record<string, string | string[] | undefined>;

/** Closing the card closes every dialog of the load too (LOAD_DIALOG_PARAMS) and removes `id`. */
const CLOSE: Record<string, null> = { id: null, ...Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])) };
/** Opening one card dialog closes any other. */
const OPEN = { status: null, cancel: null, assign: null, edit: null, new: null } as const;

const place = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : name);

/** "TQL · ref 3142728 · 2,402 mi · Spot" ("est." after estimated miles). */
function laneSub(l: LoadListRow): string {
  const miles = l.loaded_mi === null ? null : `${formatMiles(l.loaded_mi)} mi${l.loaded_mi_estimated ? " est." : ""}`;
  const type = LOAD_TYPES.find((t) => t.value === l.load_type)?.label ?? l.load_type;
  return [l.customer_name, l.customer_ref ? `ref ${l.customer_ref}` : null, miles, type].filter(Boolean).join(" · ");
}

/**
 * Whether the card shows times in more than one zone: stop times and steps
 * read in each stop's zone, everything else (changes, billing, the driver's
 * clock) in the room's `tz`. Only then does every day-time on the card carry
 * its zone's short name ("Sat 11/14 15:54 PST"); one zone throughout reads as
 * before, without names (exploratory fix A2-1). Computed once per card and
 * handed to each part.
 */
export function cardShowsZones(stops: Pick<LoadStopView, "place_timezone">[], tz: string): boolean {
  return stops.some((s) => !!s.place_timezone && s.place_timezone !== tz);
}

/**
 * The shared load card (the mockup's `.detail`), on /loads and later on /live.
 * A server component: it gets the detail read for the active room and the
 * member's rights, and offers only what the rules can accept (cardOffers).
 * `tz` is the room's zone (history steps without a stop, the change feed).
 */
export function LoadCard(p: { detail: LoadDetail; can: { edit: boolean; bill: boolean; billingOff?: boolean }; tz: string; pathname: string; searchParams: SearchParams; slots?: LoadCardSlots }): ReactNode {
  const { detail, can, tz, pathname, searchParams, slots } = p;
  const l = detail.load;
  const offers = cardOffers(detail, can);
  const zoneLabels = cardShowsZones(detail.stops, tz);
  const href = (patch: Record<string, string | null>) => loadHref(pathname, searchParams, { ...OPEN, ...patch });
  const returnTo = withParams(pathname, searchParams, {});
  const from = place(l.first_pickup_city, l.first_pickup_state, l.first_pickup_place_name);
  const to = place(l.last_delivery_city, l.last_delivery_state, l.last_delivery_place_name);

  const actions: ReactNode[] = [];
  if (offers.edit) {
    actions.push(
      <Link key="edit" href={href({ edit: l.id })} scroll={false} className={buttonClass("secondary")}>
        Edit
      </Link>,
    );
  }
  if (offers.cancel) {
    actions.push(
      <Link key="cancel" href={href({ cancel: "1" })} scroll={false} className={buttonClass("secondary")}>
        Cancel load
      </Link>,
    );
  }
  if (offers.status) {
    actions.push(
      <Link key="status" href={href({ status: "1" })} scroll={false} className={buttonClass("primary")}>
        Update status
      </Link>,
    );
  }

  return (
    <DetailPanel
      key={l.id}
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="flex-none whitespace-nowrap">{l.load_number}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-normal">
            <StatusLabel value={l.status} options={LOAD_STATUSES} />
            {l.status === "delivered" ? <StatusLabel value={l.billing_status} options={BILLING_STATUSES} /> : null}
            {slots?.headerExtra}
          </span>
        </span>
      }
      closeHref={loadHref(pathname, searchParams, CLOSE)}
      footer={actions.length ? <>{actions}</> : undefined}
    >
      <div>
        {from || to ? (
          <div className="break-words">
            <b>{from ?? "—"}</b> to <b>{to ?? "—"}</b>
          </div>
        ) : null}
        <div className="num text-secondary text-muted">{laneSub(l)}</div>
      </div>
      <LoadStops detail={detail} offers={offers} canEdit={can.edit} returnTo={returnTo} assignHref={href({ assign: "1" })} stopExtra={slots?.stopExtra} zoneLabels={zoneLabels} />
      <LoadCrew load={l} offers={offers} assignHref={offers.assign ? href({ assign: "1" }) : null} crewExtra={slots?.crewExtra} />
      <LoadCharges charges={detail.charges} loadedMi={l.loaded_mi} billing={l.billing_status} billingOff={!can.bill && !!can.billingOff && l.status === "delivered"} />
      <LoadHistory events={detail.events} stops={detail.stops} tz={tz} zoneLabels={zoneLabels} />
      <AuditFeed organizationId={l.organization_id} entityType="load" entityId={l.id} tz={tz} zoneLabels={zoneLabels} />
    </DetailPanel>
  );
}

/** The card of an id that is not a load of the active room (another room's, archived, malformed, gone). */
export function LoadCardMissing({ pathname, searchParams }: { pathname: string; searchParams: SearchParams }): ReactNode {
  return (
    <DetailPanel key="missing" title="Load" closeHref={loadHref(pathname, searchParams, CLOSE)}>
      <p className="m-0 text-text2">{errorMessage("not_found")}</p>
    </DetailPanel>
  );
}
