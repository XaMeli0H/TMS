"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { defaultDispatcher } from "@/lib/dispatchers/defaults";
import { searchLoadCustomers } from "@/lib/actions/load-pickers";
import { saveLoad } from "@/lib/actions/loads";
import { errorMessage } from "@/lib/errors/messages";
import { draftLoadFormModel, type LoadDraft } from "@/lib/loads/draft";
import { LOAD_FIELDS } from "@/lib/loads/form";
import { crewChoices, initialLoadFormModel, keyRowErrors, memberChoices, rowErrorKey, unplacedErrors, withCoDriver, withDriver, withTruckByHand, type LoadFormModel } from "@/lib/loads/form-model";
import { LOAD_TYPES } from "@/lib/loads/model";
import type { PickerEmpties } from "@/lib/loads/pickers";
import type { LoadDetail, LoadFormOptions, PlaceOption } from "@/lib/loads/types";
import type { FormState } from "@/lib/masterdata/form";
import { ChargesEditor } from "./charges-editor";
import { CrewWarning } from "./crew-warning";
import { MilesFields } from "./miles-fields";
import { RateConButton } from "./rate-con-button";
import { ShowRoute } from "./show-route";
import { StopsEditor } from "./stops-editor";

export interface LoadFormProps {
  /** The room's small lists (getLoadFormOptions). */
  options: LoadFormOptions;
  /** The load being edited (its events are not needed), or null for a new load. */
  detail: LoadDetail | null;
  /** The detail's places as getPlacesById reads them (with ZIP); the stop view's copy is used for any missing. */
  places: PlaceOption[];
  /** What each picker says when the room has nothing to choose from (pickerEmpties); absent: "No matches" as before. */
  empties?: PickerEmpties;
  /** The dispatcher of a new load: the signed-in user when an active member of the room, else null. */
  defaultDispatcherId: string | null;
  closeHref: string;
  returnTo: string;
  /** The user may edit places (a two-zone state's place offers "Change"); absent: no link. */
  canEditPlaces?: boolean;
  /** 0044: the server has Apple credentials, so "Show route" draws on Apple Maps (else the schematic). */
  appleMaps?: boolean;
  /** A new load that starts filled (a copy, or a rate confirmation); ignored with `detail`. */
  draft?: LoadDraft;
  /** A line above the fields (what the draft came from, or why there is none). */
  note?: string;
  /** The platform has an Anthropic key: a new load offers "Fill from rate confirmation" (Task 8). */
  rateCon?: boolean;
}

/** The draft's plain-input defaults; a member who is no longer active in the room is left out. */
function draftValues(options: LoadFormOptions, draft: LoadDraft | undefined): Record<string, string> {
  if (!draft) return {};
  const v: Record<string, string> = { ...draft.values };
  for (const k of ["dispatcher_member_id", "sales_rep_member_id"] as const) {
    if (v[k] !== undefined && !options.members.some((m) => m.id === v[k])) delete v[k];
  }
  return v;
}

const pick = (list: readonly ComboOption[], id: string) => (id === "" ? null : (list.find((o) => o.value === id) ?? null));

/**
 * The create and edit dialog of a load (client island). The model — customer,
 * stops with their places, crew, miles and charges — lives here, above
 * EntityForm: EntityForm remounts its fields after a failed save, and they
 * come back from this model exactly as the user left them (every row, every
 * picked option with its own label, the miles' touched flags). The other
 * fields are plain inputs refilled from the posted values (formHelpers).
 */
export function LoadForm({ options, detail, places, empties, defaultDispatcherId, closeHref, returnTo, canEditPlaces = false, appleMaps = false, draft, note, rateCon = false }: LoadFormProps) {
  const [model, setModel] = useState<LoadFormModel>(() => (draft && !detail ? draftLoadFormModel(options, draft) : initialLoadFormModel(options, detail, undefined, places)));
  // A rate confirmation read into this form (Task 8): its draft replaces the fields (the form remounts, `round`),
  // and its file is posted with the save so the new load gets it attached.
  const [filled, setFilled] = useState<{ draft: LoadDraft; round: number } | null>(null);
  const rateConFile = useRef<File | null>(null);
  const applyRateCon = useCallback(
    (d: LoadDraft, file: File) => {
      rateConFile.current = file;
      setModel(draftLoadFormModel(options, d));
      setFilled((prev) => ({ draft: d, round: (prev?.round ?? 0) + 1 }));
    },
    [options],
  );
  const update = useCallback((fn: (m: LoadFormModel) => LoadFormModel) => setModel(fn), []);
  const crew = useMemo(() => crewChoices(options, detail), [options, detail]);
  const l = detail?.load ?? null;
  const dispatchers = useMemo(() => memberChoices(options, l?.dispatcher_member_id ? { id: l.dispatcher_member_id, name: l.dispatcher_name } : null), [options, l]);
  const salesReps = useMemo(() => memberChoices(options, l?.sales_rep_member_id ? { id: l.sales_rep_member_id, name: null } : null), [options, l]);
  const row = l ?? { load_type: "spot", dispatcher_member_id: defaultDispatcherId, ...draftValues(options, filled?.draft ?? draft) };
  // The rows as they are on screen, read when a save is sent: that is the posted order.
  const modelRef = useRef(model);
  useEffect(() => {
    modelRef.current = model;
  });
  // A create that was saved but not recorded is an edit of the saved load from then on (EntityForm posts its id).
  const [savedCreate, setSavedCreate] = useState(false);
  const action = useCallback(async (prev: FormState, form: FormData): Promise<FormState> => {
    const posted = modelRef.current;
    const keys = { stops: posted.stops.map((s) => s.key), charges: posted.charges.map((c) => c.key) };
    if (rateConFile.current) form.set("rate_con_file", rateConFile.current);
    const r = await saveLoad(prev, form);
    if (r.saved) setSavedCreate(true);
    // Row errors are tied to their row (its stable key) at once, so they follow it when rows move or go.
    return r.fieldErrors ? { ...r, fieldErrors: keyRowErrors(r.fieldErrors, keys) } : r;
  }, []);
  const title = l ? `Edit ${l.load_number}` : savedCreate ? "Edit the saved load" : "New load";
  const source = filled?.draft.source;

  // Closing a changed form asks first (fix wave E-1); the dialog opens in the customer picker (E-4).
  return (
    <EntityForm
      key={filled?.round ?? 0}
      action={action}
      title={title}
      closeHref={closeHref}
      returnTo={returnTo}
      id={l?.id}
      updatedAt={l?.updated_at}
      confirmDiscard={l || savedCreate ? "Discard your changes?" : "Discard this load?"}
      focusFirstField
    >
      {(s) => (
        <>
          {rateCon && !l && !savedCreate ? <RateConButton onDraft={applyRateCon} /> : null}
          {source?.kind === "rate_con" && !l ? (
            <div className="col-span-2 flex flex-col gap-1" data-draft-note>
              <p className="m-0 text-secondary text-muted">Filled from {source.fileName}. Check every field before saving</p>
              {source.problems.length > 0 ? (
                <ul aria-label="Not read from the document" className="m-0 flex list-none flex-col gap-0.5 p-0 text-secondary text-warn">
                  {source.problems.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : note && !l ? (
            <p className="col-span-2 m-0 text-secondary text-muted" data-draft-note>
              {note}
            </p>
          ) : null}
        <Fields
          loadId={l?.id ?? null}
          tripNumber={detail?.trip?.trip_number ?? null}
          canEditPlaces={canEditPlaces}
          appleMaps={appleMaps}
          state={s}
          row={row}
          model={model}
          update={update}
          options={options}
          crew={crew}
          dispatchers={dispatchers}
          salesReps={salesReps}
          empties={empties}
        />
        </>
      )}
    </EntityForm>
  );
}

function Fields({
  state,
  row,
  model,
  update,
  options,
  crew,
  dispatchers,
  salesReps,
  empties,
  loadId,
  tripNumber,
  canEditPlaces,
  appleMaps,
}: {
  state: FormState;
  row: object;
  model: LoadFormModel;
  update: (fn: (m: LoadFormModel) => LoadFormModel) => void;
  options: LoadFormOptions;
  crew: ReturnType<typeof crewChoices>;
  dispatchers: ComboOption[];
  salesReps: ComboOption[];
  empties: PickerEmpties | undefined;
  /** The edited load (null on create): the truck's last drop for the estimate leaves it out. */
  loadId: string | null;
  /** The trip the load is in (0046): its miles are the trip's, read-only here. */
  tripNumber: string | null;
  canEditPlaces: boolean;
  appleMaps: boolean;
}): ReactNode {
  // The load fields' rules: a number field's error says what it expects (fix wave E-6).
  const f = formHelpers(state, row, LOAD_FIELDS);
  // 0042: the dispatcher is held here so a picked driver can fill it while it is empty (with the driver's own, when offered).
  const [dispatcher, setDispatcher] = useState(() => pick(dispatchers, f.value("dispatcher_member_id")));
  // 0049: the picked customer's risk lines (customerRisk), shown under the field; it warns and never blocks.
  const [customerRisk, setCustomerRisk] = useState<string[]>([]);
  const pickDriver = (driverId: string) => {
    update((m) => withDriver(m, driverId, options));
    if (dispatcher) return;
    const fill = pick(dispatchers, defaultDispatcher(null, options.drivers.find((d) => d.id === driverId) ?? null) ?? "");
    if (fill && !fill.blocked) setDispatcher(fill);
  };
  const rowError = (group: "stops" | "charges", key: string, field: string) => f.error(rowErrorKey(group, key, field));
  const leftover = Object.entries(unplacedErrors(state.fieldErrors, model));
  const field = (name: string, label: string, control: ReactNode, hint?: string) => (
    <Field label={label} name={name} error={f.error(name)} hint={hint}>
      {control}
    </Field>
  );
  return (
    <>
      {leftover.length > 0 ? (
        <ul role="alert" className="col-span-2 m-0 list-none rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
          {leftover.map(([k, code]) => (
            <li key={k}>{leftoverText(k, code)}</li>
          ))}
        </ul>
      ) : null}

      <Combobox
        name="customer_id"
        label="Customer"
        value={model.customer ? { value: model.customer.id, label: model.customer.name } : null}
        search={searchLoadCustomers}
        empty={empties?.customer}
        placeholder="Search by name or MC"
        error={f.error("customer_id")}
        onChange={(o) => {
          update((m) => ({ ...m, customer: o ? { id: o.value, name: o.label } : null }));
          const risk = (o?.data as { risk?: string[] } | undefined)?.risk;
          setCustomerRisk(Array.isArray(risk) ? risk : []);
        }}
      />
      {field("customer_ref", "Reference", <Input name="customer_ref" defaultValue={f.value("customer_ref")} maxLength={100} autoComplete="off" />)}
      {customerRisk.length > 0 ? (
        <ul role="note" aria-label="Customer warnings" className="col-span-2 m-0 list-none p-0 text-secondary text-warn">
          {customerRisk.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      <div className="col-span-2 grid grid-cols-3 gap-x-4">
        {field(
          "load_type",
          "Type",
          <Select name="load_type" defaultValue={f.value("load_type")}>
            {LOAD_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>,
        )}
        <MemberField name="dispatcher_member_id" label="Dispatcher" value={dispatcher} onChange={setDispatcher} options={dispatchers} error={f.error("dispatcher_member_id")} />
        <SalesRepField initial={pick(salesReps, f.value("sales_rep_member_id"))} options={salesReps} error={f.error("sales_rep_member_id")} />
      </div>

      <StopsEditor model={model} update={update} options={options} placeEmpty={empties?.place} canEditPlaces={canEditPlaces} listError={f.error("stops")} rowError={(key, field) => rowError("stops", key, field)} />
      <ShowRoute model={model} loadId={loadId} appleMaps={appleMaps} />

      <h3 className="col-span-2 m-0 text-sm font-semibold">Crew</h3>
      <div className="col-span-2 grid grid-cols-3 gap-x-4">
        {/* 0042: the optional co-driver of a team load sits under the driver. */}
        <div className="flex flex-col gap-2">
          <Combobox
            name="driver_id"
            label="Driver"
            value={pick(crew.drivers, model.driver_id)}
            options={crew.drivers}
            empty={empties?.driver}
            error={f.error("driver_id")}
            onChange={(o) => pickDriver(o?.value ?? "")}
          />
          <Combobox
            name="co_driver_id"
            label="Co-driver"
            value={pick(crew.coDrivers, model.co_driver_id)}
            options={crew.coDrivers.filter((o) => o.value !== model.driver_id)}
            empty={empties?.driver}
            error={f.error("co_driver_id")}
            onChange={(o) => update((m) => withCoDriver(m, o?.value ?? ""))}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Combobox
            name="truck_id"
            label="Truck"
            value={pick(crew.trucks, model.truck_id)}
            options={crew.trucks}
            empty={empties?.truck}
            error={f.error("truck_id")}
            onChange={(o) => update((m) => withTruckByHand(m, o?.value ?? "", options))}
          />
          <CrewWarning what="Truck" option={pick(crew.trucks, model.truck_id)} />
        </div>
        <div className="flex flex-col gap-2">
          <Combobox
            name="trailer_id"
            label="Trailer"
            value={pick(crew.trailers, model.trailer_id)}
            options={crew.trailers}
            empty={empties?.trailer}
            error={f.error("trailer_id")}
            onChange={(o) => update((m) => ({ ...m, equipmentTouched: true, trailer_id: o?.value ?? "" }))}
          />
          <CrewWarning what="Trailer" option={pick(crew.trailers, model.trailer_id)} />
        </div>
      </div>
      <input type="hidden" name="equipment_touched" value={model.equipmentTouched ? "1" : ""} />

      {field("commodity", "Commodity", <Input name="commodity" defaultValue={f.value("commodity")} maxLength={200} autoComplete="off" />)}
      {field("weight_lb", "Weight (lb)", <Input name="weight_lb" defaultValue={f.value("weight_lb")} inputMode="numeric" autoComplete="off" className="num" />)}
      <MilesFields model={model} update={update} options={options} error={f.error} loadId={loadId} tripNumber={tripNumber} />

      <ChargesEditor model={model} update={update} listError={f.error("charges")} rowError={(key, field) => rowError("charges", key, field)} />

      <div className="col-span-2">{field("notes", "Notes", <Textarea name="notes" defaultValue={f.value("notes")} maxLength={2000} rows={2} />)}</div>
    </>
  );
}

/**
 * A dispatcher or sales rep picker (decision 13): the members with the loads
 * right; a load's current one without it is kept as the value, and the line
 * under the field says so while it is chosen.
 */
function MemberField({ name, label, value, onChange, options, error }: { name: string; label: string; value: ComboOption | null; onChange: (o: ComboOption | null) => void; options: ComboOption[]; error?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Combobox name={name} label={label} value={value} options={options} error={error} onChange={onChange} />
      {value?.blocked ? <p className="m-0 -mt-2 text-secondary text-warn">{`${value.label}: ${value.blocked}.`}</p> : null}
    </div>
  );
}

function SalesRepField({ initial, options, error }: { initial: ComboOption | null; options: ComboOption[]; error?: string }) {
  const [chosen, setChosen] = useState(initial);
  return <MemberField name="sales_rep_member_id" label="Sales rep" value={chosen} onChange={setChosen} options={options} error={error} />;
}

/** "Stop 2: Invalid." for a row key, the message alone otherwise. */
function leftoverText(key: string, code: string): string {
  const m = /^(stops|charges)\.(\d+)\./.exec(key);
  const what = m ? `${m[1] === "stops" ? "Stop" : "Charge"} ${Number(m[2]) + 1}: ` : "";
  return `${what}${errorMessage(code)}`;
}
