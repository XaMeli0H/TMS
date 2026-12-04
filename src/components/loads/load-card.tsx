import Link from "next/link";
import type { ReactNode } from "react";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { errorMessage } from "@/lib/errors/messages";
import { formatMiles } from "@/lib/format/distance";
import { sameClock, todayIn } from "@/lib/format/datetime";
import { actualMilesEditable, billingNote, cardOffers, eventZone, importedNote, isImported } from "@/lib/loads/card";
import { cardMiles } from "@/lib/loads/card-miles";
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";
import type { LoadDetail } from "@/lib/loads/types";
import { LOAD_DIALOG_PARAMS, LOAD_NOTICE_PARAM, loadHref, loadNoticeText, tripPanelHref } from "@/lib/loads/urls";
import { withParams } from "@/lib/shell/params";
import type { LoadListRow, LoadProfitRow, LoadStopView } from "@/types/database";
import { chargesTotalCents, rateBasisCents } from "@/lib/loads/money";
import { papersMissing, TONU_PAPERS } from "@/lib/accounting/papers";
import { LoadBilling } from "./load-billing";
import { LoadCharges } from "./load-charges";
import { LoadCrew } from "./load-crew";
import { LoadDocuments } from "./load-documents";
import { LoadHistory } from "./load-history";
import { LoadStops } from "./load-stops";
import { RouteMap } from "./route-map";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { PendingCharges } from "./pending-charges";
import { ProfitBlock } from "./profit-block";
import { LoadWarnings } from "./load-warnings";

/**
 * What a later phase adds to the card (Phase 3, /live): a risk pill in the
 * header, an ETA line under each stop, hours-of-service tiles under the crew.
 * `stopExtra` runs here on the server and is never handed to a client component.
 */
export interface LoadCardSlots {
  headerExtra?: ReactNode;
  stopExtra?: (stop: LoadStopView, ctx: CardZoneContext) => ReactNode;
  crewExtra?: ReactNode | ((ctx: CardZoneContext) => ReactNode);
  /** Times a slot prints in a stop's zone (the ETA), so the card's zone decision counts them. */
  zoneInstants?: ZonedInstant[];
  /** Loads queued with this one on its truck (queueChain): the warnings name no "is also on" line for them. */
  chainedLoadIds?: readonly string[];
}

/** What the card tells each part, slots included: whether every day-time carries its zone's name (cardShowsZones). */
export type CardZoneContext = { zoneLabels: boolean };
type ZonedInstant = { iso: string; tz: string };

type SearchParams = Record<string, string | string[] | undefined>;

/** Closing the card closes every dialog of the load too (LOAD_DIALOG_PARAMS) and removes `id`. */
const CLOSE: Record<string, null> = { id: null, [LOAD_NOTICE_PARAM]: null, ...Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])) };
/** Opening one card dialog closes any other. */
const OPEN = { status: null, cancel: null, assign: null, edit: null, new: null, copy: null, actual: null, [LOAD_NOTICE_PARAM]: null } as const;

const place = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : name);

/** "TQL · ref 3142728 · 2,402 mi · Spot" ("est." after estimated miles). */
function laneSub(l: LoadListRow): string {
  const miles = l.loaded_mi === null ? null : `${formatMiles(l.loaded_mi)} mi${l.loaded_mi_estimated ? " est." : ""}`;
  const type = LOAD_TYPES.find((t) => t.value === l.load_type)?.label ?? l.load_type;
  return [l.customer_name, l.customer_ref ? `ref ${l.customer_ref}` : null, miles, type].filter(Boolean).join(" · ");
}

/**
 * Whether the card shows times in more than one zone: stop times and steps
 * read in each stop's zone, everything else (changes, documents, the driver's
 * clock, the ETA) in `tz`, the reader's display zone (SessionContext.displayTimezone:
 * their own zone, else the room's). Zones differ for a reader when, at a time the
 * card prints in a stop's zone, that zone's short name or offset is not the
 * room's (Detroit in a New York room never; Phoenix in a Denver room in
 * summer only). Only then does every day-time on the card carry its zone's
 * short name ("Sat 11/14 15:54 PST"); otherwise the card reads as before
 * (exploratory fix A2-1, A2-5). Computed once per card and handed to each part.
 */
export function cardShowsZones(detail: Pick<LoadDetail, "stops" | "events">, tz: string, extra: ZonedInstant[] = []): boolean {
  const shown: ZonedInstant[] = [...extra];
  for (const s of detail.stops) {
    if (!s.place_timezone) continue;
    for (const iso of [s.appointment_start, s.appointment_end, s.arrived_at, s.departed_at]) if (iso) shown.push({ iso, tz: s.place_timezone });
  }
  for (const e of detail.events) {
    const z = eventZone(detail.stops, e, tz);
    shown.push({ iso: e.occurred_at, tz: z }, { iso: e.recorded_at, tz: z });
  }
  return shown.some((t) => !sameClock(t.iso, t.tz, tz));
}

/**
 * The shared load card (the mockup's `.detail`), on /loads and later on /live.
 * A server component: it gets the detail read for the active room and the
 * member's rights, and offers only what the rules can accept (cardOffers).
 * `can.bill` (accounting edit) also reviews documents (Accept, Reject) and
 * acts on the invoice (Billing); `can.accountingView` links its number to the
 * printable invoice.
 * `tz` is the room's zone: business days (warnings, billing's "today").
 * `displayTz` (default `tz`) is the reader's zone for event times: history
 * steps without a stop, documents, the change feed, and the zone decision.
 */
export function LoadCard(p: {
  detail: LoadDetail;
  can: { edit: boolean; bill: boolean; accountingView?: boolean; billingOff?: boolean; accountingOff?: boolean }; tz: string; displayTz?: string; pathname: string; searchParams: SearchParams; slots?: LoadCardSlots;
  /** 0047: the estimated profit (getLoadProfit); null without the rights to see it. */
  profit?: LoadProfitRow | null;
  /** 0048: the load's company files and comments, read by the page (load-card-extras.tsx). */
  extras?: { companyFiles: ReactNode; comments: ReactNode } }): ReactNode {
  const { detail, can, tz, pathname, searchParams, slots } = p;
  const displayTz = p.displayTz ?? tz;
  const l = detail.load;
  const offers = cardOffers(detail, can);
  // Imported history (0031): read-only, no billing or documents; the mark and the line say why.
  const imported = isImported(l);
  const tonu = detail.charges.filter((c) => c.kind === "tonu");
  const zoneLabels = cardShowsZones(detail, displayTz, slots?.zoneInstants);
  const crewExtra = typeof slots?.crewExtra === "function" ? slots.crewExtra({ zoneLabels }) : slots?.crewExtra;
  const href = (patch: Record<string, string | null>) => loadHref(pathname, searchParams, { ...OPEN, ...patch });
  const returnTo = withParams(pathname, searchParams, {});
  const notice = loadNoticeText(searchParams[LOAD_NOTICE_PARAM]);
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
  if (offers.duplicate) {
    actions.push(
      <Link key="duplicate" href={href({ new: "1", copy: l.id })} scroll={false} className={buttonClass("secondary")}>
        Duplicate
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
            {l.status === "delivered" && !imported ? <StatusLabel value={l.billing_status} options={BILLING_STATUSES} /> : null}
            {imported ? (
              <span data-imported>
                <Pill tone="neutral">Imported</Pill>
              </span>
            ) : null}
            {slots?.headerExtra}
          </span>
        </span>
      }
      closeHref={loadHref(pathname, searchParams, CLOSE)}
      footer={actions.length ? <>{actions}</> : undefined}
    >
      {notice ? (
        <p role="status" className="m-0 rounded-control border border-line bg-[color-mix(in_srgb,var(--warn)_7%,var(--bg))] px-3 py-2 font-[550] text-warn">
          {notice}
        </p>
      ) : null}
      <LoadWarnings detail={detail} tz={tz} chained={slots?.chainedLoadIds} />
      <div>
        {from || to ? (
          <div className="[overflow-wrap:anywhere]">
            <b>{from ?? "—"}</b> to <b>{to ?? "—"}</b>
          </div>
        ) : null}
        {/* A long reference without spaces breaks instead of running off the card (OPS-6). */}
        <div data-card-sub className="num text-secondary text-muted [overflow-wrap:anywhere]">
          {laneSub(l)}
        </div>
        {detail.trip ? (
          <div className="mt-1">
            <Link href={tripPanelHref(detail.trip.id)} className="font-[550]">
              Trip {detail.trip.trip_number}
            </Link>
          </div>
        ) : null}
        {imported ? (
          <p data-imported-note className="m-0 mt-1 text-secondary text-text2 [overflow-wrap:anywhere]">
            {importedNote(l)}
          </p>
        ) : null}
      </div>
      <LoadStops detail={detail} offers={offers} canEdit={can.edit} returnTo={returnTo} assignHref={href({ assign: "1" })} stopExtra={slots?.stopExtra} zoneLabels={zoneLabels} />
      {detail.route ? (
        <DetailSection title="Route">
          <RouteMap stops={detail.route.stops} legs={detail.route.legs} appleMaps={detail.route.appleMaps} />
        </DetailSection>
      ) : null}
      <LoadMiles miles={cardMiles(l, rateBasisCents(detail.charges))} tripRpm={detail.trip?.rpm ?? null} editHref={can.edit && actualMilesEditable(l) ? href({ actual: "1" }) : null} />
      <LoadCrew load={l} offers={offers} assignHref={offers.assign ? href({ assign: "1" }) : null} crewExtra={crewExtra} />
      <LoadCharges charges={detail.charges} loadedMi={l.loaded_mi} note={imported ? null : billingNote(l, can)} />
      {imported ? null : <PendingCharges key={l.id} loadId={l.id} status={l.status} charges={detail.pendingCharges ?? []} edit={can.edit} />}
      {p.profit && !imported ? <ProfitBlock row={p.profit} /> : null}
      {imported ? null : (
        <LoadBilling
          load={{ id: l.id, load_number: l.load_number, updated_at: l.updated_at, status: l.status, billing_status: l.billing_status, total_cents: chargesTotalCents(l.status === "cancelled" ? tonu : detail.charges), tonu_cents: chargesTotalCents(tonu) }}
          invoices={detail.invoices ?? []}
          can={{ bill: can.bill, accountingView: (can.accountingView ?? false) && !can.accountingOff, accountingOff: can.accountingOff }}
          today={todayIn(tz)}
          statusHref={href({ status: "1" })}
          papersMissing={papersMissing(detail.documents ?? [], l.status === "cancelled" ? TONU_PAPERS : undefined)}
        />
      )}
      {imported ? null : (
        <LoadDocuments load={l} documents={detail.documents ?? []} uploadLink={detail.uploadLink ?? null} can={{ edit: can.edit, review: can.bill }} tz={displayTz} returnTo={returnTo} zoneLabels={zoneLabels} />
      )}
      {p.extras?.companyFiles}
      {p.extras?.comments}
      <LoadHistory events={detail.events} stops={detail.stops} tz={displayTz} zoneLabels={zoneLabels} />
      <AuditFeed organizationId={l.organization_id} entityType="load" entityId={l.id} tz={displayTz} zoneLabels={zoneLabels} />
    </DetailPanel>
  );
}

/** 0044: the planned and actual miles and the rate per mile, with the typed correction for an editor. */
function LoadMiles({ miles, tripRpm, editHref }: { miles: ReturnType<typeof cardMiles>; tripRpm: string | null; editHref: string | null }): ReactNode {
  if (!miles.planned && !miles.actual && !tripRpm && !editHref) return null;
  return (
    <DetailSection title="Miles">
      <div className="num flex flex-col gap-0.5 text-text2">
        {miles.planned ? <div>{miles.planned}</div> : null}
        {miles.actual ? <div>{miles.actual}</div> : null}
        {miles.rpm ? <div>{miles.rpm}</div> : null}
        {/* 0046: the trip's RPM next to the load's own. */}
        {tripRpm ? <div>{tripRpm}</div> : null}
      </div>
      {editHref ? (
        <Link href={editHref} scroll={false} className={`${buttonClass("secondary")} mt-1.5`}>
          Edit actual miles
        </Link>
      ) : null}
    </DetailSection>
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
