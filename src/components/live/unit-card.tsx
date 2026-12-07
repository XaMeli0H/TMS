import { formatUsPhone } from "@/lib/format/us";
import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { stopPlace } from "@/lib/dispatch/load-estimate";
import type { TruckListItem, TruckState } from "@/lib/dispatch/live-model";
import { trailerLines, trailerView, type TrailerFix } from "@/lib/dispatch/trailer-pairing";
import { relativeAge } from "@/lib/dispatch/truck-view";
import { truckNameParts } from "@/lib/dispatch/truck-label";
import { coordinatesText, ENGINE_LAST_TEXT, MOTION_TEXT, newPlaceHref, speedText, unitHos, vitalsView } from "@/lib/dispatch/unit-card";
import type { UnitCardExtras } from "@/lib/dispatch/unit-card-queries";
import { formatDayTime } from "@/lib/format/datetime";
import { formatStopWindow } from "@/lib/loads/fcfs";
import { currentStopIndex } from "@/lib/loads/status-machine";
import { unitKey } from "@/lib/maintenance/form";
import { reportProblemHref } from "@/lib/maintenance/screen";
import { googleMapsHref } from "@/lib/maps/google-link";
import { equipmentTypeText } from "@/lib/trailers/model";
import { zoneLine } from "@/lib/zones/model";
import type { MapZone } from "@/lib/zones/model";
import { TRUCK_STATUSES } from "@/lib/trucks/model";
import type { EngineState, LiveTruckRow, LoadListRow, LoadStopView } from "@/types/database";
import { CameraPanel } from "./camera-still";
import { CopyCoordinates } from "./copy-coordinates";
import { EtaLine } from "./eta-line";
import { HosTiles } from "./hos-tiles";
import { RiskPill } from "./risk-pill";

/** The truck list's dot tones (free-truck-list.tsx), restated here: that module is a client one. */
const MOTION_DOT: Record<TruckState, StatusTone> = { moving: "ok", stopped: "idle", offline: "idle" };

/** Where "Find a load" leads: the loads not yet given a truck. */
export const FIND_LOAD_HREF = "/loads?tab=booked";

/** The engine's dot: running is ok, idling wants attention, off is quiet. */
const ENGINE_DOT: Record<EngineState, StatusTone> = { on: "ok", idle: "warn", off: "idle" };

const LINE_TONE = { ok: "text-ok", warn: "text-warn", muted: "text-muted", plain: "text-text2" } as const;

const LINK = "font-semibold underline-offset-2 hover:underline";

export interface UnitCardCan {
  trucks: boolean;
  drivers: boolean;
  trailers: boolean;
  /** places:edit: Create place here. */
  placesEdit: boolean;
  /** maintenance:edit: Report a problem. */
  maintenanceEdit: boolean;
  /** dispatch:edit: Request new photo. */
  dispatchEdit: boolean;
}

const STILL_KIND = { trip_start: "trip start", trip_end: "trip end", requested: "on request" } as const;

/** The road camera still's address and caption, or null without one or once its link has expired. */
function stillView(still: UnitCardExtras["still"], truckId: string, now: Date, tz: string) {
  if (!still || !(Date.parse(still.url_expires_at) > now.getTime())) return null;
  const ageMin = Math.max(0, Math.floor((now.getTime() - Date.parse(still.taken_at)) / 60000));
  return { href: `/live/still/${encodeURIComponent(truckId)}?t=${encodeURIComponent(still.taken_at)}`, caption: `Road camera · ${STILL_KIND[still.kind]} · ${relativeAge(ageMin, still.taken_at, now, tz)}` };
}

const place = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : name);
const lane = (l: LoadListRow) => `${place(l.first_pickup_city, l.first_pickup_state, l.first_pickup_place_name) ?? "—"} to ${place(l.last_delivery_city, l.last_delivery_state, l.last_delivery_place_name) ?? "—"}`;

/** "Pickup · Groveport, OH" and its appointment, in the stop's zone. */
function StopLine({ stop, roomTz, now }: { stop: LoadStopView; roomTz: string; now: Date }) {
  const tz = stop.place_timezone || roomTz;
  return (
    <div className="flex flex-col">
      <span className="[overflow-wrap:anywhere]">
        <span className="text-text2">{stop.stop_type === "pickup" ? "Pickup" : "Delivery"}</span> · {stopPlace(stop)}
      </span>
      <span className="num text-secondary text-muted">{formatStopWindow(stop.appointment_start, stop.appointment_end, tz, stop.fcfs === true, now)}</span>
    </div>
  );
}

function LoadBlock({
  load,
  stops,
  estimate,
  href,
  roomTz,
  displayTz,
  now,
}: {
  load: LoadListRow;
  stops: readonly LoadStopView[];
  estimate: StopEstimate | null;
  href: string;
  roomTz: string;
  displayTz: string;
  now: Date;
}) {
  const at = currentStopIndex(stops);
  const stop = at === null ? null : stops[at];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link href={href} scroll={false} className={`num ${LINK}`}>
          {load.load_number}
        </Link>
        {estimate ? <RiskPill estimate={estimate} /> : null}
      </div>
      <div className="flex flex-col">
        <span className="[overflow-wrap:anywhere]">{lane(load)}</span>
        <span className="text-secondary text-muted [overflow-wrap:anywhere]">{load.customer_name}</span>
      </div>
      {stop ? <StopLine stop={stop} roomTz={roomTz} now={now} /> : null}
      {stop && estimate ? <EtaLine estimate={estimate} stopTz={stop.place_timezone || roomTz} etaTz={displayTz} /> : null}
    </div>
  );
}

/**
 * The unit card of the live map (`?truck=`, spec 2026-11-29 phase A), in the
 * load card's slot: the truck (plate, unit, status, make, model and year),
 * where it is (location, speed and heading, moving or stopped or no signal,
 * the fix's age, Google Maps, the coordinates), its driver (name, phone, duty
 * status and hours), its trailer (the driver's open trailer assignment), its
 * load (under way, else the next planned one, else "No load" with Find a
 * load), its last road camera still (Camera, last, so that on a phone the
 * driver and the trailer come first), then Open truck, Create place here and
 * Report a problem. What the reader's modules do not allow is left out
 * (`can`); the page itself needs dispatch and loads at view. On a phone a
 * bottom sheet over the map.
 * `roomTz`: appointments of stops without a zone; `displayTz`: event times
 * (the fix, the clock, the ETA).
 */
export function UnitCard(p: {
  truck: LiveTruckRow;
  item: TruckListItem;
  extras: UnitCardExtras;
  loads: { current: LoadListRow | null; next: LoadListRow | null };
  stopsByLoad: Record<string, LoadStopView[]>;
  estimates: Record<string, StopEstimate | null>;
  loadHrefFor: (loadId: string) => string;
  can: UnitCardCan;
  roomTz: string;
  displayTz: string;
  now: Date;
  closeHref: string;
  /** The zone the truck is in (Places view only), or null. */
  zone?: MapZone | null;
}): ReactNode {
  const { truck: t, item, extras, loads, can, now } = p;
  const name = truckNameParts({ plate: t.plate_number, unit: t.unit_number });
  const sub = extras.truck ? [extras.truck.year, extras.truck.make, extras.truck.model].filter(Boolean).join(" ") : "";
  const fix = item.lat !== null && item.lng !== null ? { lat: item.lat, lng: item.lng } : null;
  const motion = [MOTION_TEXT[item.state], fix ? speedText(t.speed_mph, t.heading_deg) : null].filter(Boolean).join(" · ");
  const hos = unitHos(t);
  const driverName = extras.driver ? `${extras.driver.first_name} ${extras.driver.last_name}` : t.driver_name;
  const trailer = extras.trailer;
  const road = stillView(extras.still, t.truck_id, now, p.displayTz);
  const vitals = vitalsView(extras.vitals, now, p.displayTz);
  const toFix = (q: { lat: number; lng: number; speed_mph: number | null; heading_deg: number | null; located_at: string; location_label: string | null }): TrailerFix => ({ lat: Number(q.lat), lng: Number(q.lng), speedMph: q.speed_mph === null ? null : Number(q.speed_mph), headingDeg: q.heading_deg, at: q.located_at, label: q.location_label });
  const truckFix: TrailerFix | null = fix && item.locatedAt ? { ...fix, speedMph: t.speed_mph === null ? null : Number(t.speed_mph), headingDeg: t.heading_deg, at: item.locatedAt, label: null } : null;
  const lines = can.trailers
    ? trailerLines(
        trailerView({
          truck: truckFix,
          assigned: trailer ? { id: trailer.id, fix: extras.trailerFix ? toFix(extras.trailerFix) : null } : null,
          others: extras.nearbyTrailers.map((n) => ({ id: n.trailer_id, unit_number: n.unit_number, fix: toFix(n) })),
          now,
        }),
        now,
        p.displayTz,
      )
    : [];

  const actions: ReactNode[] = [];
  if (can.trucks) {
    actions.push(
      <Link key="truck" href={`/trucks?id=${encodeURIComponent(t.truck_id)}`} className={buttonClass("secondary", "sm")}>
        Open truck
      </Link>,
    );
  }
  if (can.placesEdit && fix) {
    actions.push(
      <Link key="place" href={newPlaceHref(fix.lat, fix.lng, item.location)} className={buttonClass("secondary", "sm")}>
        Create place here
      </Link>,
    );
  }
  if (can.maintenanceEdit) {
    actions.push(
      <Link key="problem" href={reportProblemHref(unitKey("truck", t.truck_id))} className={buttonClass("secondary", "sm")}>
        Report a problem
      </Link>,
    );
  }

  return (
    <DetailPanel
      key={t.truck_id}
      phone="sheet"
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="num flex-none whitespace-nowrap">
            {name.primary}
            {name.secondary ? <span className="font-normal text-muted">{` · unit ${name.secondary}`}</span> : null}
          </span>
          <span className="text-[13px] font-normal">
            <StatusLabel value={t.truck_status} options={TRUCK_STATUSES} />
          </span>
        </span>
      }
      closeHref={p.closeHref}
      footer={actions.length ? <div className="flex flex-wrap gap-2 [&>*]:flex-1">{actions}</div> : undefined}
    >
      {sub ? (
        <p data-unit-sub className="m-0 -mt-1.5 text-secondary text-muted">
          {sub}
        </p>
      ) : null}

      <DetailSection title="Where">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-col">
            <span className="[overflow-wrap:anywhere]">{fix ? (item.location ?? "Location not reported") : "No position yet"}</span>
            <span className="num flex items-center gap-1.5 text-secondary text-text2">
              <StatusDot tone={MOTION_DOT[item.state]} />
              {motion}
            </span>
            {p.zone ? (
              // No signal: the zone of the last fix, muted like the engine line, so it does not read as where the truck is now.
              <span data-unit-zone className={`text-secondary ${item.state === "offline" ? "text-muted" : p.zone.kind === "restricted" ? "text-bad" : "text-text2"}`}>
                {zoneLine(p.zone)}
              </span>
            ) : null}
            {vitals.fuel || vitals.engine ? (
              <span data-unit-vitals className="num flex flex-wrap items-center gap-x-1.5 text-secondary text-text2">
                {vitals.fuel ? (
                  <span title={formatDayTime(vitals.fuel.at, p.displayTz, now)} className={vitals.fuel.low ? "text-warn" : undefined}>
                    {vitals.fuel.text}
                    {vitals.fuel.stale ? <span className="text-muted">{` · ${vitals.fuel.ago}`}</span> : null}
                  </span>
                ) : null}
                {vitals.fuel && vitals.engine ? <span aria-hidden="true">·</span> : null}
                {vitals.engine ? (
                  // No signal: the engine's last report, muted and without its dot, so it does not read as its state now.
                  item.state === "offline" ? (
                    <span title={`Reported ${formatDayTime(vitals.engine.at, p.displayTz, now)}`} className="text-muted">
                      {ENGINE_LAST_TEXT[vitals.engine.state]}
                    </span>
                  ) : (
                    <span title={`Reported ${formatDayTime(vitals.engine.at, p.displayTz, now)}`} className="flex items-center gap-1.5">
                      <StatusDot tone={ENGINE_DOT[vitals.engine.state]} />
                      {vitals.engine.text}
                    </span>
                  )
                ) : null}
              </span>
            ) : null}
            {fix && item.locatedAt ? (
              <span className="num text-secondary text-muted" title={formatDayTime(item.locatedAt, p.displayTz, now)}>
                {`Position ${item.ago ?? "now"}`}
              </span>
            ) : null}
          </div>
          {fix ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <a href={googleMapsHref(fix.lat, fix.lng)} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                Open in Google Maps
              </a>
              <CopyCoordinates text={coordinatesText(fix.lat, fix.lng)} />
              <span className="num text-secondary text-muted">{coordinatesText(fix.lat, fix.lng)}</span>
            </div>
          ) : null}
        </div>
      </DetailSection>

      <DetailSection title="Driver">
        {t.driver_id === null ? (
          <p className="m-0 text-muted">No driver assigned</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline gap-x-2">
              {can.drivers ? (
                <Link href={`/drivers?id=${encodeURIComponent(t.driver_id)}`} className={LINK}>
                  {driverName ?? "Driver"}
                </Link>
              ) : (
                <span className="font-semibold">{driverName ?? "Driver"}</span>
              )}
              {extras.driver?.phone ? (
                <a href={`tel:${extras.driver.phone.replace(/[^\d+]/g, "")}`} className="num text-text2 underline-offset-2 hover:underline">
                  {formatUsPhone(extras.driver.phone)}
                </a>
              ) : null}
            </div>
            {/* 0042: the co seat of a team truck. */}
            {t.co_driver_name ? <p className="m-0 text-text2">{`Co-driver: ${t.co_driver_name}`}</p> : null}
            <HosTiles hos={hos} tz={p.displayTz} now={now} />
          </div>
        )}
      </DetailSection>

      {can.trailers ? (
        <DetailSection title="Trailer">
          {trailer ? (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <Link href={`/trailers?id=${encodeURIComponent(trailer.id)}`} className={`num ${LINK}`}>
                {trailer.unit_number}
              </Link>
              <span className="text-text2">{equipmentTypeText(trailer.equipment_type, trailer.equipment_type_option?.label)}</span>
              {trailer.plate_number ? <span className="num text-muted">{[trailer.plate_number, trailer.plate_state].filter(Boolean).join(" ")}</span> : null}
            </div>
          ) : (
            <p className="m-0 text-muted">No trailer assigned</p>
          )}
          {lines.length ? (
            <div className="mt-1.5 flex flex-col gap-0.5 text-secondary">
              {lines.map((l) => (
                <span key={l.state} data-trailer-state={l.state} className={`num [overflow-wrap:anywhere] ${LINE_TONE[l.tone]}`}>
                  {l.trailerId && l.unit ? (
                    <>
                      {l.text.slice(0, l.text.indexOf(l.unit))}
                      <Link href={`/trailers?id=${encodeURIComponent(l.trailerId)}`} className={LINK}>
                        {l.unit}
                      </Link>
                      {l.text.slice(l.text.indexOf(l.unit) + l.unit.length)}
                    </>
                  ) : (
                    l.text
                  )}
                </span>
              ))}
            </div>
          ) : null}
        </DetailSection>
      ) : null}

      <DetailSection title={loads.current ? "Load" : loads.next ? "Next load" : "Load"}>
        {loads.current ? (
          <div className="flex flex-col gap-1.5">
            <LoadBlock
              load={loads.current}
              stops={p.stopsByLoad[loads.current.id] ?? []}
              estimate={p.estimates[loads.current.id] ?? null}
              href={p.loadHrefFor(loads.current.id)}
              roomTz={p.roomTz}
              displayTz={p.displayTz}
              now={now}
            />
            {loads.next ? (
              <p className="m-0 text-secondary text-muted">
                Then{" "}
                <Link href={p.loadHrefFor(loads.next.id)} scroll={false} className={`num ${LINK}`}>
                  {loads.next.load_number}
                </Link>
              </p>
            ) : null}
          </div>
        ) : loads.next ? (
          <LoadBlock
            load={loads.next}
            stops={p.stopsByLoad[loads.next.id] ?? []}
            estimate={p.estimates[loads.next.id] ?? null}
            href={p.loadHrefFor(loads.next.id)}
            roomTz={p.roomTz}
            displayTz={p.displayTz}
            now={now}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">No load</span>
            <Link href={FIND_LOAD_HREF} className={buttonClass("secondary", "sm")}>
              Find a load
            </Link>
          </div>
        )}
      </DetailSection>

      <CameraPanel
        truckId={t.truck_id}
        still={road}
        samsara={extras.samsara}
        canRequest={p.can.dispatchEdit && extras.canRequestPhoto}
        dispatchEdit={p.can.dispatchEdit}
        requestedAt={extras.photoRequest?.requestedAt ?? null}
        nowMs={now.getTime()}
      />
    </DetailPanel>
  );
}
