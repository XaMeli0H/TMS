"use client";

import Link from "next/link";
import { useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Dialog, DIALOG_FOOTER } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { assignLoad } from "@/lib/actions/loads";
import type { FormState } from "@/lib/masterdata/form";
import { CrewWarning } from "./crew-warning";
import { fieldError, FormAlert, LoadFormIds, useLoadAction } from "./form-state";

/** A driver of the picker with the units of the driver's open assignments. */
export interface AssignDriver {
  option: ComboOption;
  truck_id: string | null;
  trailer_id: string | null;
  /** 0042: the other seat of the team truck this driver sits in (crewFromTruck); absent or null: none. */
  co_driver_id?: string | null;
}

/** Plain data from the server (LoadDialogs). */
export interface AssignDialogProps {
  loadId: string;
  loadNumber: string;
  updatedAt: string;
  closeHref: string;
  returnTo: string;
  drivers: AssignDriver[];
  trucks: ComboOption[];
  trailers: ComboOption[];
  /** The co-driver picker (0042): the drivers, with the load's own co-driver kept choosable. */
  coDrivers: ComboOption[];
  /** The load's crew now; an entry may be outside the lists (a terminated driver, an archived unit). */
  current: { driver: ComboOption | null; coDriver: ComboOption | null; truck: ComboOption | null; trailer: ComboOption | null };
  /**
   * A driver to start with instead of the current one (the Planner's "Assign here"): one of
   * `drivers` (LoadDialogs checks it), with that driver's truck and trailer where listed.
   * The user still confirms; assignLoad checks everything again.
   */
  preselectedDriverId?: string | null;
}

const CREW_FIELDS = ["driver_id", "co_driver_id", "truck_id", "trailer_id"] as const;

/** The option `id` names: from the list, else the load's current one; never built from a posted label. */
function pick(id: string | undefined, list: readonly ComboOption[], current: ComboOption | null): ComboOption | null {
  if (!id) return null;
  return list.find((o) => o.value === id) ?? (current?.value === id ? current : null);
}

type Crew = { driver: ComboOption | null; truck: ComboOption | null; trailer: ComboOption | null };
type CrewProps = Pick<AssignDialogProps, "drivers" | "trucks" | "trailers" | "current" | "preselectedDriverId">;
/** Why the chosen driver's own truck or trailer was not filled in (a unit the server would refuse), or null. */
type Hints = { truck: string | null; trailer: string | null };
type Followed = { option: ComboOption | null; hint: string | null };

/**
 * The driver's own unit `id` as the picker lists it, to fill in: a unit the
 * server would refuse (`blocked`) is left out with a hint naming it and why
 * ("Truck 1031 can't be assigned: annual inspection expired. Choose another
 * truck."), so the dialog never starts on a crew that cannot be saved (QA ops,
 * OPS-1). `option` is null too when the list does not have the unit.
 */
export function followUnit(kind: "truck" | "trailer", id: string | null | undefined, list: readonly ComboOption[]): Followed {
  const o = pick(id ?? undefined, list, null);
  if (!o?.blocked) return { option: o, hint: null };
  const name = o.label.split(" · ")[0];
  const reason = o.blocked.replace(/^Can't assign: /, "");
  return { option: null, hint: `${kind === "truck" ? "Truck" : "Trailer"} ${name} can't be assigned: ${reason}. Choose another ${kind}.` };
}

/**
 * The pickers' first values when nothing was posted: the preselected driver
 * (when listed) with the units of that driver's open assignments, a unit the
 * lists do not have falling back to the load's own, a blocked one left empty
 * with its hint; else the load's crew.
 */
export function initialCrew(p: CrewProps): Crew & { hints: Hints } {
  const chosen = p.preselectedDriverId ? p.drivers.find((d) => d.option.value === p.preselectedDriverId) : undefined;
  if (!chosen) return { driver: p.current.driver, truck: p.current.truck, trailer: p.current.trailer, hints: { truck: null, trailer: null } };
  const truck = followUnit("truck", chosen.truck_id, p.trucks);
  const trailer = followUnit("trailer", chosen.trailer_id, p.trailers);
  return {
    driver: chosen.option,
    truck: truck.option ?? (truck.hint ? null : p.current.truck),
    trailer: trailer.option ?? (trailer.hint ? null : p.current.trailer),
    hints: { truck: truck.hint, trailer: trailer.hint },
  };
}

/** The hint under a picker (a unit not filled in, and why). */
function UnitHint({ id, text }: { id: string; text: string | null }) {
  return text ? (
    <p id={id} data-crew-hint className="m-0 -mt-2 text-secondary text-warn [overflow-wrap:anywhere]">
      {text}
    </p>
  ) : null;
}

/**
 * The four pickers. Truck and trailer follow the chosen driver's units
 * (defaultEquipment) until the user picks one by hand; clearing the driver
 * also clears a truck and trailer that only followed (un-assign: the load
 * becomes booked again). A unit the server would refuse is not followed: the
 * field stays empty with a hint. An empty co-driver is filled from the driver's
 * team truck (0042), and one not picked by hand follows a new driver; clearing the driver clears it too (a co-driver needs a driver). Remounted with the posted ids after a failed submit.
 */
function CrewFields({ p, state }: { p: AssignDialogProps; state: FormState }) {
  const v = state.values;
  const unitsOf = (driverId: string | undefined) => p.drivers.find((d) => d.option.value === driverId) ?? null;
  const [first] = useState(() => initialCrew(p));
  const [driver, setDriver] = useState(() => (v ? pick(v.driver_id, p.drivers.map((d) => d.option), p.current.driver) : first.driver));
  const [truck, setTruck] = useState(() => (v ? pick(v.truck_id, p.trucks, p.current.truck) : first.truck));
  const [trailer, setTrailer] = useState(() => (v ? pick(v.trailer_id, p.trailers, p.current.trailer) : first.trailer));
  // A preselected driver ("Assign here") starts a new crew, without the load's co-driver.
  // The other seat of a driver's team truck, when the server takes that driver as co-driver.
  const teamMate = (driverId: string | undefined) => {
    const id = unitsOf(driverId)?.co_driver_id;
    const o = id ? p.coDrivers.find((c) => c.value === id) : undefined;
    return o && !o.blocked ? o : null;
  };
  const [coDriver, setCoDriver] = useState(() => (v ? pick(v.co_driver_id, p.coDrivers, p.current.coDriver) : p.preselectedDriverId && first.driver?.value !== p.current.driver?.value ? teamMate(first.driver?.value) : p.current.coDriver));
  const [hints, setHints] = useState<Hints>(() => (v ? { truck: null, trailer: null } : first.hints));
  // After a failed submit, a unit counts as picked by hand only when it is neither the
  // load's own nor the posted driver's (a terminated driver is not in the list).
  const byHand = (posted: string | undefined, own: string | null | undefined, current: ComboOption | null) => !!posted && posted !== (own ?? "") && posted !== (current?.value ?? "");
  const [truckByHand, setTruckByHand] = useState(() => !!v && byHand(v.truck_id, unitsOf(v.driver_id)?.truck_id, p.current.truck));
  const [trailerByHand, setTrailerByHand] = useState(() => !!v && byHand(v.trailer_id, unitsOf(v.driver_id)?.trailer_id, p.current.trailer));
  // A co-driver picked by hand stays with a new driver; one that came with the load or a
  // driver's team truck follows the driver, as the load form's withDriver does (final review 1).
  const [coDriverByHand, setCoDriverByHand] = useState(() => !!v && byHand(v.co_driver_id, unitsOf(v.driver_id)?.co_driver_id, p.current.coDriver));

  const onDriver = (o: ComboOption | null) => {
    setDriver(o);
    if (o === null || coDriver?.value === o.value) setCoDriver(null);
    if (o !== null && (!coDriverByHand || coDriver === null || coDriver.value === o.value)) setCoDriver(teamMate(o.value));
    const units = o ? unitsOf(o.value) : null;
    const next = { ...hints };
    if (!truckByHand) {
      const f = units?.truck_id ? followUnit("truck", units.truck_id, p.trucks) : { option: null, hint: null };
      setTruck(o === null ? null : f.hint ? null : (f.option ?? truck));
      next.truck = o === null ? null : f.hint;
    }
    if (!trailerByHand) {
      const f = units?.trailer_id ? followUnit("trailer", units.trailer_id, p.trailers) : { option: null, hint: null };
      setTrailer(o === null ? null : f.hint ? null : (f.option ?? trailer));
      next.trailer = o === null ? null : f.hint;
    }
    setHints(next);
  };

  return (
    <>
      <Combobox name="driver_id" label="Driver" value={driver} onChange={onDriver} options={p.drivers.map((d) => d.option)} empty={{ text: "No drivers to choose from." }} placeholder="Choose a driver" error={fieldError(state, "driver_id")} />
      <Combobox name="co_driver_id" label="Co-driver" value={coDriver} onChange={(o) => { setCoDriver(o); setCoDriverByHand(o !== null); }} options={p.coDrivers} empty={{ text: "No drivers to choose from." }} placeholder="No co-driver" error={fieldError(state, "co_driver_id")} />
      <Combobox
        name="truck_id"
        label="Truck"
        value={truck}
        onChange={(o) => {
          setTruck(o);
          setTruckByHand(true);
          setHints((h) => ({ ...h, truck: null }));
        }}
        options={p.trucks}
        empty={{ text: "No trucks to choose from." }}
        placeholder="The driver's truck"
        error={fieldError(state, "truck_id")}
      />
      <UnitHint id="truck_id-crew-hint" text={hints.truck} />
      <CrewWarning what="Truck" option={truck} />
      <Combobox
        name="trailer_id"
        label="Trailer"
        value={trailer}
        onChange={(o) => {
          setTrailer(o);
          setTrailerByHand(true);
          setHints((h) => ({ ...h, trailer: null }));
        }}
        options={p.trailers}
        empty={{ text: "No trailers to choose from." }}
        placeholder="The driver's trailer"
        error={fieldError(state, "trailer_id")}
      />
      <UnitHint id="trailer_id-crew-hint" text={hints.trailer} />
      <CrewWarning what="Trailer" option={trailer} />
    </>
  );
}

/** Assign or change the crew of a load (`?assign=1`, with `assign_driver=<id>` to start from that driver). */
export function AssignDialog(p: AssignDialogProps) {
  const { state, formAction, version } = useLoadAction(assignLoad, p.updatedAt);
  return (
    <Dialog open title={`Crew of load ${p.loadNumber}`} closeHref={p.closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
        <FormAlert state={state} fields={CREW_FIELDS} />
        <div key={JSON.stringify(state.values ?? null)} className="flex flex-col gap-3">
          <CrewFields p={p} state={state} />
        </div>
        <p className="m-0 text-secondary text-muted">An empty truck or trailer takes the driver&apos;s own. Clear the driver to unassign the load.</p>
        {/* Assign is the first and only submit button, so Enter in a picker with a closed list assigns. */}
        <div className={DIALOG_FOOTER}>
          <Link href={p.closeHref} scroll={false} className={buttonClass("secondary")}>
            Close
          </Link>
          <SubmitButton>Assign</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
