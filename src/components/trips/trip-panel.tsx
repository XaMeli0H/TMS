"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { fieldError, FormAlert, useLoadAction } from "@/components/loads/form-state";
import { RouteMap } from "@/components/loads/route-map";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { DetailPanel } from "@/components/shell/detail-panel";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { addLoadToTrip, moveTripStop, removeLoadFromTrip, setTripActualMiles, setTripMiles } from "@/lib/actions/trips";
import { formatMiles } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import type { PlannedLeg, RouteStop } from "@/lib/loads/route";
import type { PanelLoad, PanelStop } from "@/lib/trips/view";

/** What the page reads for the panel (getTripPanel); serializable. */
export interface TripPanelView {
  trip: { id: string; trip_number: string; updated_at: string };
  /** In the shared order; `place` and `window` already in the stop's zone. */
  stops: (PanelStop & { place: string; window: string })[];
  loads: (PanelLoad & { customer: string; href: string })[];
  totals: { grossCents: number; loadedMi: number | null; emptyMi: number | null; rpmLoadedCents: number | null; rpmAllCents: number | null };
  /** 0047: null without the rights to see profit; cents null when a load's profit is not known. */
  profit?: { cents: number | null } | null;
  candidates: { id: string; load_number: string; customer_name: string }[];
  route: { stops: RouteStop[]; legs: PlannedLeg[] };
  appleMaps: boolean;
}

const miles = (v: number | null) => (v === null ? "—" : `${formatMiles(v)} mi`);
const rpm = (c: number | null) => (c === null ? "—" : formatCents(c));

/** The hidden fields of every trip form: the trip, its version, and the room it was opened in. */
function TripIds({ tripId, version }: { tripId: string; version: string }) {
  return (
    <>
      <input type="hidden" name="trip_id" value={tripId} />
      <input type="hidden" name="updated_at" value={version} />
      <RoomIdField />
    </>
  );
}

/**
 * The trip panel (`/loads?trip=<id>`, spec section G): the shared order of
 * stops with "Move up" and "Move down", the trip's loads and totals, the
 * chain's route, and for an editor "Add load", "Remove from trip", the trip's
 * miles (while no load is frozen) and its actual miles. Every write is a trip
 * action; the database checks the rules again.
 */
export function TripPanel({ view, canEdit, closeHref }: { view: TripPanelView; canEdit: boolean; closeHref: string }): ReactNode {
  const { trip, totals } = view;
  const frozen = view.loads.some((l) => l.frozen);
  return (
    <DetailPanel key={trip.id} title={`Trip ${trip.trip_number}`} closeHref={closeHref}>
      <div data-testid="trip-totals" className="num flex flex-col gap-0.5 text-text2">
        <div>
          Gross <b>{formatCents(totals.grossCents)}</b> · {miles(totals.loadedMi)} loaded · {miles(totals.emptyMi)} empty
        </div>
        <div>
          RPM {rpm(totals.rpmLoadedCents)} loaded · {rpm(totals.rpmAllCents)} all-mile
        </div>
        {view.profit ? <div>Estimated profit {view.profit.cents === null ? "not known" : <b>{formatCents(view.profit.cents)}</b>}</div> : null}
      </div>
      <TripStops view={view} canEdit={canEdit} />
      <DetailSection title="Route">
        <RouteMap stops={view.route.stops} legs={view.route.legs} appleMaps={view.appleMaps} />
      </DetailSection>
      <TripLoads view={view} canEdit={canEdit} />
      {canEdit && view.loads.length < 5 ? <AddLoad view={view} /> : null}
      {canEdit && !frozen ? <MilesForm view={view} kind="planned" /> : null}
      {canEdit ? <MilesForm view={view} kind="actual" /> : null}
    </DetailPanel>
  );
}

function TripStops({ view, canEdit }: { view: TripPanelView; canEdit: boolean }) {
  const { state, formAction, pending, version } = useLoadAction(moveTripStop, view.trip.updated_at);
  return (
    <DetailSection title="Stops">
      <FormAlert state={state} fields={[]} />
      <ol aria-label="Trip stops" className="m-0 flex list-none flex-col gap-2 p-0">
        {view.stops.map((s) => (
          <li key={s.stop_id} className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-start gap-2">
            <span className="num text-muted">{s.position}</span>
            <div className="min-w-0">
              <div className="[overflow-wrap:anywhere]">
                {s.stop_type === "pickup" ? "Pickup" : "Delivery"} · {s.place}
              </div>
              <div className="num text-secondary text-muted">
                {s.load_number} · {s.window}
              </div>
            </div>
            {canEdit ? (
              <div className="flex gap-1">
                {([-1, 1] as const).map((delta) => (
                  <form key={delta} action={formAction}>
                    <TripIds tripId={view.trip.id} version={version} />
                    <input type="hidden" name="stop_id" value={s.stop_id} />
                    <input type="hidden" name="delta" value={String(delta)} />
                    <Button type="submit" size="sm" disabled={pending || !(delta < 0 ? s.canUp : s.canDown)}>
                      {delta < 0 ? "Move up" : "Move down"}
                    </Button>
                  </form>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    </DetailSection>
  );
}

function TripLoads({ view, canEdit }: { view: TripPanelView; canEdit: boolean }) {
  const { state, formAction, pending, version } = useLoadAction(removeLoadFromTrip, view.trip.updated_at);
  return (
    <DetailSection title="Loads">
      <FormAlert state={state} fields={[]} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {view.loads.map((l) => (
          <li key={l.id} className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link href={l.href} className="font-[550]">
                {l.load_number}
              </Link>{" "}
              · {l.customer}
              <div className="num text-secondary text-muted">
                {formatCents(l.grossCents)} · {miles(l.loadedMi)} loaded · {miles(l.emptyMi)} empty · RPM {rpm(l.rpmLoadedCents)}
              </div>
            </div>
            {canEdit ? (
              <form action={formAction}>
                <TripIds tripId={view.trip.id} version={version} />
                <input type="hidden" name="load_id" value={l.id} />
                <Button type="submit" size="sm" disabled={pending} aria-label={`Remove ${l.load_number} from trip`}>
                  Remove from trip
                </Button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}

function AddLoad({ view }: { view: TripPanelView }) {
  const { state, formAction, version } = useLoadAction(addLoadToTrip, view.trip.updated_at);
  const [picked, setPicked] = useState("");
  return (
    <DetailSection title="Add load">
      {view.candidates.length === 0 ? (
        <p className="m-0 text-secondary text-muted">No open loads with this crew or without one.</p>
      ) : (
        <form action={formAction} className="flex flex-col gap-2">
          <TripIds tripId={view.trip.id} version={version} />
          <FormAlert state={state} fields={["load_id"]} />
          <Field label="Load" name="load_id" error={fieldError(state, "load_id")}>
            <Select name="load_id" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Choose a load</option>
              {view.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.load_number} · {c.customer_name}
                </option>
              ))}
            </Select>
          </Field>
          <div>
            <SubmitButton size="sm">Add to trip</SubmitButton>
          </div>
        </form>
      )}
    </DetailSection>
  );
}

/** The trip's typed totals: planned (setTripMiles) or actual (setTripActualMiles), split in the planned shares' proportion. */
function MilesForm({ view, kind }: { view: TripPanelView; kind: "planned" | "actual" }) {
  const planned = kind === "planned";
  const { state, formAction, version } = useLoadAction(planned ? setTripMiles : setTripActualMiles, view.trip.updated_at);
  const names = planned ? (["loaded_mi", "empty_mi"] as const) : (["actual_loaded_mi", "actual_empty_mi"] as const);
  const shown = (name: string, stored: number | null) => state.values?.[name] ?? (stored === null ? "" : String(stored));
  return (
    <DetailSection title={planned ? "Trip miles" : "Actual miles"}>
      <form action={formAction} noValidate className="flex flex-col gap-2">
        <TripIds tripId={view.trip.id} version={version} />
        <FormAlert state={state} fields={names} />
        <p className="m-0 text-secondary text-text2">
          {planned ? "Typed totals are split between the loads in proportion to their computed shares." : "Typed totals are split between the loads in proportion to their planned miles."}
        </p>
        <div key={JSON.stringify(state.values ?? null)} className="grid grid-cols-2 gap-3">
          <Field label="Loaded miles" name={names[0]} error={fieldError(state, names[0])}>
            <Input name={names[0]} inputMode="decimal" className="num" defaultValue={planned ? shown(names[0], view.totals.loadedMi) : shown(names[0], null)} />
          </Field>
          <Field label="Empty miles" name={names[1]} error={fieldError(state, names[1])}>
            <Input name={names[1]} inputMode="decimal" className="num" defaultValue={planned ? shown(names[1], view.totals.emptyMi) : shown(names[1], null)} />
          </Field>
        </div>
        <div>
          <SubmitButton size="sm">{planned ? "Save trip miles" : "Save actual miles"}</SubmitButton>
        </div>
      </form>
    </DetailSection>
  );
}
