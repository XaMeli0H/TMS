import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/live/auto-refresh";
import { liveCardSlots } from "@/components/live/card-slots";
import { LiveScreen } from "@/components/live/live-screen";
import { UnitCard } from "@/components/live/unit-card";
import { cardShowsZones, LoadCard } from "@/components/loads/load-card";
import { loadCardExtras } from "@/components/loads/load-card-extras";
import { LoadDialogs } from "@/components/loads/load-dialogs";
import { LoadNotFound } from "@/components/loads/load-not-found";
import { TopBar } from "@/components/shell/top-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { defaultLiveLayer, liveLayerOf, selectedRoute, selectedTrip } from "@/lib/dispatch/live-model";
import { getLiveData, getLoadLiveInfo } from "@/lib/dispatch/live-queries";
import { truckLoads } from "@/lib/dispatch/unit-card";
import { getUnitCardExtras } from "@/lib/dispatch/unit-card-queries";
import { formatCents } from "@/lib/format/money";
import { accountingSwitchedOff, billingSwitchedOff } from "@/lib/loads/card";
import { currentStopIndex } from "@/lib/loads/status-machine";
import { getLoadProfit } from "@/lib/profit/queries";
import { getLoadDetail } from "@/lib/loads/queries";
import { appleMapsConfigured } from "@/lib/maps/apple-token";
import { LOAD_DIALOG_PARAMS } from "@/lib/loads/urls";
import { withParams } from "@/lib/shell/params";
import { markersWithZones, truckZones } from "@/lib/zones/live";
import { roomZones } from "@/lib/zones/queries";

export const metadata: Metadata = { title: "Live map · TMS" };

const PATHNAME = "/live";
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Choosing a load closes any open dialog. */
const CLOSE_DIALOGS = Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])) as Record<string, null>;

/**
 * The live map (spec 5.7, 10а.5): active loads by risk, the trucks on the
 * map, the selected load's route and trip strip, and the shared load card;
 * a truck chosen on the truck layers (`?truck=`) opens its unit card in the
 * same slot (unit-card.tsx), an open load (`?id=`) taking precedence.
 * Guarded by dispatch:view; the trip data lives in the loads views, so
 * without loads:view the screen says so instead of showing half of it.
 * Every read is bound to the active room; the page re-reads every minute.
 *
 * On a phone (docs/mobile.md) the list is a bottom sheet over the map
 * (live-sheet.tsx), and a load chosen in it is first shown on the map
 * (`?view=map`: route, trip strip and Open load; no card is rendered), the
 * card opening full screen from there. A desktop never makes that URL.
 */
export default async function LivePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireModule("dispatch");
  const sp = await searchParams;
  if (!hasModuleAccess(s, "loads", "view")) {
    return (
      <>
        <TopBar title="Live map" />
        <EmptyState title="Live map needs access to Loads" body="Ask an admin to give you view access to Loads." />
      </>
    );
  }

  const organizationId = s.organization.id;
  const now = new Date();
  // The room's zone for the week's KPIs; the reader's display zone for event times (a fix's day, "as of", the ETA).
  // Map zones (places with a zone kind) only for members with Places view, read alongside the live data.
  const [data, zones] = await Promise.all([getLiveData(organizationId, s.timezone, now, s.displayTimezone), hasModuleAccess(s, "places", "view") ? roomZones(organizationId) : Promise.resolve([])]);
  const zoneOf = truckZones(data.allTrucks, zones);
  const openId = first(sp.id) ?? null;

  const items = data.groups.flatMap((g) => g.items);
  const defaultLayer = defaultLiveLayer(items.length);
  const layer = liveLayerOf(first(sp.layer), defaultLayer);
  // `view` (a phone's "on the map", below) is dropped by the list's links: a desktop never carries it.
  const hrefFor = Object.fromEntries(items.map((it) => [it.loadId, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: it.loadId, view: null })]));
  const selected = openId ? (items.find((it) => it.loadId === openId) ?? null) : null;
  // A phone shows a load chosen in the list on the map first (`?view=map`, live-sheet.tsx): its route
  // and trip strip with Open load, the card closed. Only an active load of the list can be shown so.
  const onMap = first(sp.view) === "map" && selected !== null;
  // The truck list of the Free trucks (or All trucks) layer: choosing a truck (`?truck=`) centres the map on it.
  const truckLayer = layer === "all" ? "all" : "free";
  const truckList = truckLayer === "all" ? data.allTrucks : data.freeTrucks;
  const truckHrefFor = Object.fromEntries(truckList.map((t) => [t.truckId, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: null, view: null, layer: truckLayer, truck: t.truckId })]));
  const truckId = layer !== "loads" ? (first(sp.truck) ?? null) : null;
  const selectedTruckId = truckId !== null && truckList.some((t) => t.truckId === truckId) ? truckId : null;

  // The selected active load: its route from the truck's marker (none from the truck for a queued load).
  const selectedStops = selected ? (data.stopsByLoad[selected.loadId] ?? []) : [];
  const route = selectedRoute(selected, selectedStops, data.markers);

  let card: ReactNode = null;
  let cardEstimate = null;
  // The card's zone decision: the trip strip names zones exactly when the card does (R-3).
  let cardZones = false;
  if (openId && !onMap) {
    const detail = await getLoadDetail(organizationId, openId);
    if (detail) {
      const profit = (await getLoadProfit(s, [detail.load.id]))?.[0] ?? null;
      const info = await getLoadLiveInfo(organizationId, detail.load, detail.stops, now);
      cardEstimate = info.estimate;
      const at = currentStopIndex(detail.stops);
      const current = at === null ? null : detail.stops[at];
      const slots = liveCardSlots(info, current?.place_timezone ?? s.timezone, current?.id ?? null, s.displayTimezone, now);
      cardZones = cardShowsZones(detail, s.displayTimezone, slots.zoneInstants);
      card = (
        <LoadCard
          detail={detail}
          can={{ edit: hasModuleAccess(s, "loads", "edit"), bill: hasModuleAccess(s, "accounting", "edit"), accountingView: hasModuleAccess(s, "accounting", "view"), billingOff: billingSwitchedOff(s), accountingOff: accountingSwitchedOff(s) }}
          tz={s.timezone}
          displayTz={s.displayTimezone}
          pathname={PATHNAME}
          searchParams={sp}
          profit={profit}
          slots={slots}
          extras={await loadCardExtras(s, detail.load, now)}
        />
      );
    } else {
      // The same sentence as /loads for a missing, another company's or malformed id; Close keeps the map's parameters.
      card = <LoadNotFound pathname={PATHNAME} searchParams={sp} />;
    }
  } else if (!openId && selectedTruckId) {
    // The unit card of the chosen truck (spec 2026-11-29): from the rows already read, plus its own small reads.
    const truckRow = data.liveTrucks.find((t) => t.truck_id === selectedTruckId);
    const item = truckList.find((t) => t.truckId === selectedTruckId);
    if (truckRow && item) {
      const can = {
        trucks: hasModuleAccess(s, "trucks", "view"),
        drivers: hasModuleAccess(s, "drivers", "view"),
        trailers: hasModuleAccess(s, "trailers", "view"),
        placesEdit: hasModuleAccess(s, "places", "edit"),
        dispatchEdit: hasModuleAccess(s, "dispatch", "edit"),
        maintenanceEdit: hasModuleAccess(s, "maintenance", "edit"),
      };
      const extras = await getUnitCardExtras(organizationId, { truckId: truckRow.truck_id, driverId: truckRow.driver_id }, can);
      card = (
        <UnitCard
          truck={truckRow}
          item={item}
          extras={extras}
          loads={truckLoads(data.activeLoads, truckRow.truck_id, truckRow.active_load_id)}
          stopsByLoad={data.stopsByLoad}
          estimates={Object.fromEntries(items.map((it) => [it.loadId, it.estimate]))}
          // The load opens in the load card over the map; closing it comes back to this card (`?truck=` stays).
          loadHrefFor={(loadId) => withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: loadId, view: null })}
          can={can}
          roomTz={s.timezone}
          displayTz={s.displayTimezone}
          now={now}
          closeHref={withParams(PATHNAME, sp, { truck: null })}
          zone={zoneOf[truckRow.truck_id] ?? null}
        />
      );
    }
  }

  // The strip shows the card's estimate when the card is open for it, so the two never disagree.
  const strip = selectedTrip(selected, selectedStops, cardEstimate, s.timezone);
  const trip = strip ? { ...strip, etaTz: s.displayTimezone, zoneLabels: cardZones } : null;

  const k = data.kpis;
  return (
    <>
      <TopBar
        title="Live map"
        kpis={[
          { label: "Active", value: String(k.active) },
          { label: "Late", value: String(k.late), tone: "bad" },
          { label: "At risk", value: String(k.atRisk), tone: "warn" },
          { label: "Free trucks today", value: String(k.freeTrucks) },
          { label: "Linehaul this week", value: formatCents(k.linehaulWeekCents, { cents: false }) },
        ]}
        action={<AutoRefresh />}
      />
      <LiveScreen
        model={{ ...data, markers: markersWithZones(data.markers, zoneOf) }}
        zones={zones}
        truckZones={zoneOf}
        hrefFor={hrefFor}
        truckHrefFor={truckHrefFor}
        selectedId={openId}
        selectedTruckId={selectedTruckId}
        layer={layer}
        defaultLayer={defaultLayer}
        route={route}
        trip={trip}
        tz={s.displayTimezone}
        searchParams={sp}
        card={card}
        mapFocus={
          onMap && selected
            ? { loadNumber: selected.loadNumber, lane: selected.lane, openHref: withParams(PATHNAME, sp, { view: null }), closeHref: withParams(PATHNAME, sp, { id: null, view: null }) }
            : null
        }
        appleMaps={appleMapsConfigured()}
      />
      <LoadDialogs session={s} pathname={PATHNAME} searchParams={sp} />
    </>
  );
}
