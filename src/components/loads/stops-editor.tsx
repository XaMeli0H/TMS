"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboEmpty } from "@/components/ui/combobox";
import { cx } from "@/components/ui/cx";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-field";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { searchLoadPlaces } from "@/lib/actions/load-pickers";
import {
  addStop,
  canAddStop,
  canMoveStop,
  canRemoveStop,
  moveStop,
  removeStop,
  setStopPlace,
  setStopText,
  setStopType,
  zoneLabel,
  type LoadFormModel,
  type StopRow,
} from "@/lib/loads/form-model";
import { MAX_STOPS } from "@/lib/loads/model";
import { placeOption } from "@/lib/loads/pickers";
import type { LoadFormOptions, PlaceOption } from "@/lib/loads/types";
import type { StopType } from "@/types/database";
import { IconButton } from "./row-button";

type Update = (fn: (m: LoadFormModel) => LoadFormModel) => void;
/** Where focus goes after the next render: a row's first field, one of its move buttons, or the Add buttons. */
type Focus = { key: string; what: "first" | "up" | "down" } | { key: null; what: "add" };

const TYPE_LABEL: Record<StopType, string> = { pickup: "Pickup", delivery: "Delivery" };

/**
 * The stops of a load, in order. Each row posts `stops.<i>.*` by its index;
 * React keys rows by their stable key, so a moved row keeps its fields. Fixed
 * rows (lockedStopCount) post their id, type and — once reached — place
 * through hidden inputs; their window, reference and notes stay editable.
 * Every row button is type="button": Enter in a field saves the form.
 */
export function StopsEditor({
  model,
  update,
  options,
  placeEmpty,
  listError,
  rowError,
}: {
  model: LoadFormModel;
  update: Update;
  options: LoadFormOptions;
  /** What the place picker says when the room has no places at all. */
  placeEmpty?: ComboEmpty;
  /** The message of a list-level error ("stops"). */
  listError: string | undefined;
  /** The message of a row's field error, by the row's stable key (errors follow their row). */
  rowError: (key: string, field: string) => string | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<Focus | null>(null);

  useLayoutEffect(() => {
    const f = focus.current;
    if (!f || !root.current) return;
    focus.current = null;
    let el: HTMLElement | null = null;
    if (f.key === null) el = root.current.querySelector<HTMLElement>("[data-add-stop]:not(:disabled)");
    else {
      const row = root.current.querySelector<HTMLElement>(`[data-stop-key="${CSS.escape(f.key)}"]`);
      if (f.what === "first") el = row?.querySelector<HTMLElement>("select:not(:disabled), input:not([type=hidden]):not(:disabled)") ?? null;
      else el = row?.querySelector<HTMLElement>(`[data-move="${f.what}"]:not(:disabled)`) ?? row?.querySelector<HTMLElement>("[data-move]:not(:disabled)") ?? null;
    }
    el?.focus();
  });

  const add = (type: StopType) =>
    update((m) => {
      const next = addStop(m, type);
      if (next !== m) focus.current = { key: next.stops[next.stops.length - 1].key, what: "first" };
      return next;
    });
  const byKey = (key: string, fn: (m: LoadFormModel, i: number) => LoadFormModel) =>
    update((m) => {
      const i = m.stops.findIndex((s) => s.key === key);
      return i === -1 ? m : fn(m, i);
    });
  const move = (key: string, delta: -1 | 1) =>
    byKey(key, (m, i) => {
      focus.current = { key, what: delta === -1 ? "up" : "down" };
      return moveStop(m, i, delta, options);
    });
  const remove = (key: string) =>
    byKey(key, (m, i) => {
      const next = removeStop(m, i, options);
      if (next !== m) {
        const neighbour = next.stops[i] ?? next.stops[i - 1];
        focus.current = neighbour ? { key: neighbour.key, what: "first" } : { key: null, what: "add" };
      }
      return next;
    });

  const canAdd = canAddStop(model);
  return (
    <div ref={root} className="col-span-2 flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold">Stops</h3>
      {listError ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {listError}
        </p>
      ) : null}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {model.stops.map((s, i) => (
          <li key={s.key} data-stop-key={s.key}>
            <StopRowFields
              row={s}
              index={i}
              count={model.stops.length}
              canUp={canMoveStop(model, i, -1)}
              canDown={canMoveStop(model, i, 1)}
              canRemove={canRemoveStop(model, i)}
              error={(field) => rowError(s.key, field)}
              onType={(t) => byKey(s.key, (m, j) => setStopType(m, j, t, options))}
              onPlace={(p) => byKey(s.key, (m, j) => setStopPlace(m, j, p, options))}
              onText={(field, value) => byKey(s.key, (m, j) => setStopText(m, j, field, value))}
              onMove={(d) => move(s.key, d)}
              onRemove={() => remove(s.key)}
              placeEmpty={placeEmpty}
            />
          </li>
        ))}
      </ol>
      {/* A delivered load takes no new stop: the buttons are not offered at all there. */}
      {model.closed ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" data-add-stop onClick={() => add("pickup")} disabled={!canAdd}>
            <Icon name="plus" />
            Add pickup
          </Button>
          <Button size="sm" data-add-stop onClick={() => add("delivery")} disabled={!canAdd}>
            <Icon name="plus" />
            Add delivery
          </Button>
          {canAdd ? null : <p className="m-0 text-secondary text-muted">A load can have up to {MAX_STOPS} stops.</p>}
        </div>
      )}
    </div>
  );
}

function StopRowFields(p: {
  row: StopRow;
  index: number;
  count: number;
  canUp: boolean;
  canDown: boolean;
  canRemove: boolean;
  error: (field: string) => string | undefined;
  onType: (t: StopType) => void;
  onPlace: (p: PlaceOption | null) => void;
  onText: (field: "start_local" | "end_local" | "reference" | "notes", value: string) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  placeEmpty?: ComboEmpty;
}): ReactNode {
  const { row, index: i } = p;
  const n = `stops.${i}`;
  const place = row.place;
  const zone = place ? zoneLabel(place.timezone) : null;
  const typeError = p.error("stop_type");
  const placeError = p.error("place_id");
  const ordinal = `stop ${i + 1}`;
  const placeLine = place ? `${place.city}, ${place.state}${place.zip ? ` ${place.zip}` : ""}` : null;
  return (
    <fieldset className="m-0 flex flex-col gap-2 rounded-control border border-line p-3">
      <legend className="sr-only">
        Stop {i + 1} of {p.count}: {TYPE_LABEL[row.stop_type]}
      </legend>
      {row.id ? <input type="hidden" name={`${n}.id`} value={row.id} /> : null}
      {row.locked !== "none" ? <input type="hidden" name={`${n}.stop_type`} value={row.stop_type} /> : null}
      {row.locked === "place" && place ? <input type="hidden" name={`${n}.place_id`} value={place.id} /> : null}

      <div className="flex items-start gap-2 max-md:flex-wrap">
        <span className="mt-[26px] w-5 shrink-0 text-right text-muted num">{i + 1}</span>
        {row.locked === "none" ? (
          <div className="w-32 shrink-0 max-md:w-auto max-md:min-w-0 max-md:flex-1">
            <Field label="Type" name={`${n}.stop_type`} error={typeError}>
              <Select name={`${n}.stop_type`} defaultValue={row.stop_type} onChange={(e) => p.onType(e.target.value as StopType)}>
                <option value="pickup">Pickup</option>
                <option value="delivery">Delivery</option>
              </Select>
            </Field>
          </div>
        ) : (
          <FixedText label="Type" className="w-32 shrink-0 max-md:w-auto max-md:flex-1" error={typeError} name={`${n}.stop_type`}>
            {TYPE_LABEL[row.stop_type]}
          </FixedText>
        )}
        <div className="min-w-0 flex-1 max-md:order-last max-md:basis-full">
          {row.locked === "place" ? (
            <FixedText label="Place" name={`${n}.place_id`} error={placeError}>
              <span className="font-medium">{place?.name ?? "Unknown place"}</span>
              {placeLine ? <span className="text-muted"> · {placeLine}</span> : null}
              <span className="ml-2">
                <Pill tone="neutral">Reached</Pill>
              </span>
            </FixedText>
          ) : (
            <>
              <Combobox
                name={`${n}.place_id`}
                label="Place"
                value={place ? placeOption(place) : null}
                search={searchLoadPlaces}
                empty={p.placeEmpty}
                placeholder="Search by name, city or ZIP"
                error={placeError}
                onChange={(o) => p.onPlace(o ? (o.data as PlaceOption) : null)}
              />
              {place ? (
                <p className={cx("m-0 mt-1 text-secondary", place.is_banned ? "font-semibold text-bad" : "text-muted")}>
                  {placeLine}
                  {place.is_banned ? " · banned" : ""}
                  {row.locked === "type" ? <span className="text-muted"> · current stop</span> : null}
                </p>
              ) : null}
            </>
          )}
        </div>
        {/* A fixed row cannot move or go: its buttons are not offered (the space stays, so rows line up). */}
        <div className={cx("mt-[22px] flex w-[84px] shrink-0 items-center justify-end gap-1 max-md:w-auto max-md:mt-[21px]", row.locked !== "none" && "invisible")} aria-hidden={row.locked !== "none" || undefined}>
          {row.locked === "none" ? (
            <>
              <IconButton label={`Move ${ordinal} up`} icon="up" data-move="up" disabled={!p.canUp} onClick={() => p.onMove(-1)} />
              <IconButton label={`Move ${ordinal} down`} icon="down" data-move="down" disabled={!p.canDown} onClick={() => p.onMove(1)} />
              <IconButton label={`Remove ${ordinal}`} icon="x" disabled={!p.canRemove} onClick={p.onRemove} />
            </>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-2 pl-7 pr-[92px] max-md:grid-cols-1 max-md:px-0">
        <Field label={zone ? `Window start (${zone})` : "Window start (choose a place first)"} name={`${n}.start_local`} error={p.error("start_local")}>
          <DateTimeField name={`${n}.start_local`} value={row.start_local} onChange={(e) => p.onText("start_local", e.target.value)} />
        </Field>
        <Field label={zone ? `Window end (${zone})` : "Window end (choose a place first)"} name={`${n}.end_local`} error={p.error("end_local")}>
          <DateTimeField name={`${n}.end_local`} value={row.end_local} onChange={(e) => p.onText("end_local", e.target.value)} />
        </Field>
        <Field label="Reference" name={`${n}.reference`} error={p.error("reference")}>
          <Input name={`${n}.reference`} value={row.reference} maxLength={100} autoComplete="off" onChange={(e) => p.onText("reference", e.target.value)} />
        </Field>
        <Field label="Notes" name={`${n}.notes`} error={p.error("notes")}>
          <Input name={`${n}.notes`} value={row.notes} maxLength={2000} autoComplete="off" onChange={(e) => p.onText("notes", e.target.value)} />
        </Field>
      </div>
    </fieldset>
  );
}

/** A fixed value shown as text where a control would be, with its own label and error, all real text. */
function FixedText({ label, name, error, className, children }: { label: string; name: string; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <span className="font-medium text-text2">{label}</span>
      {/* Plain text, read in order after its label; the error below is its own alert. */}
      <p className="m-0 py-1.5">{children}</p>
      {error ? (
        <p id={`${name}-error`} role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
