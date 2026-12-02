"use client";

import { useState } from "react";
import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { saveFleetOption, setFleetOptionArchived } from "@/lib/actions/fleet-options";
import { saveFleetListLayout } from "@/lib/actions/fleet-options";
import { FLEET_OPTION_KINDS, FLEET_OPTION_LABEL_MAX, optionChoice, orderByLayout, type FleetListLayout, type FleetOptionKind } from "@/lib/fleet/options";
import { FORM_STATE_REFUSAL, type RefusalOptions } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import type { FleetOption } from "@/types/database";

type Option = Pick<FleetOption, "id" | "kind" | "label" | "archived_at" | "updated_at">;
type AddState = FormState & { added?: number };

const FIELDS = ["label"] as const;

/** A new name: on success the input is emptied (the form is re-keyed by the count of names added). */
async function add(prev: AddState, form: FormData): Promise<AddState> {
  const next = await saveFleetOption(prev, form);
  return next.error || next.fieldErrors ? { ...next, added: prev.added } : { added: (prev.added ?? 0) + 1 };
}

/** One name of the room: rename in place, archive; read-only without admin: edit. */
function LiveRow({ option, readOnly }: { option: Option; readOnly: boolean }) {
  const [state, action] = useFormAction(saveFleetOption, {}, FORM_STATE_REFUSAL);
  const [archiveState, archive] = useFormAction(setFleetOptionArchived, {}, FORM_STATE_REFUSAL);
  if (readOnly) return <li className="py-1.5">{option.label}</li>;
  const error = fieldError(state, "label");
  return (
    <li className="flex flex-col gap-1 py-1.5">
      <div className="flex items-center gap-2">
        <form action={action} noValidate aria-label={`Rename ${option.label}`} className="flex flex-1 items-center gap-2">
          <RoomIdField />
          <input type="hidden" name="id" value={option.id} />
          <input type="hidden" name="updated_at" value={option.updated_at} />
          <input type="hidden" name="kind" value={option.kind} />
          <Input
            key={`${option.updated_at}|${state.values?.label ?? ""}`}
            name="label"
            aria-label="Name"
            defaultValue={state.values?.label ?? option.label}
            maxLength={FLEET_OPTION_LABEL_MAX}
            required
            aria-invalid={error ? true : undefined}
            className="flex-1"
          />
          <SubmitButton variant="secondary" size="sm">
            Rename
          </SubmitButton>
        </form>
        <form action={archive}>
          <RoomIdField />
          <input type="hidden" name="id" value={option.id} />
          <input type="hidden" name="archived" value="1" />
          <SubmitButton variant="ghost" size="sm">
            Archive
          </SubmitButton>
        </form>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
      <FormAlert state={state} fields={FIELDS} />
      <FormAlert state={archiveState} fields={[]} />
    </li>
  );
}

/** An archived name: out of the pickers, kept by the units that have it; Restore brings it back. */
function ArchivedRow({ option, readOnly }: { option: Option; readOnly: boolean }) {
  const [state, restore] = useFormAction(setFleetOptionArchived, {}, FORM_STATE_REFUSAL);
  return (
    <li className="flex flex-col gap-1 py-1.5">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-muted">{option.label}</span>
        {readOnly ? null : (
          <form action={restore}>
            <RoomIdField />
            <input type="hidden" name="id" value={option.id} />
            <input type="hidden" name="archived" value="0" />
            <SubmitButton variant="ghost" size="sm">
              Restore
            </SubmitButton>
          </form>
        )}
      </div>
      <FormAlert state={state} fields={[]} />
    </li>
  );
}

function AddRow({ kind, title }: { kind: FleetOptionKind; title: string }) {
  const [state, action] = useFormAction<AddState>(add, {}, FORM_STATE_REFUSAL as RefusalOptions<AddState>);
  const error = fieldError(state, "label");
  return (
    <form action={action} noValidate aria-label={`Add to ${title.toLowerCase()}`} className="flex flex-col gap-1 pt-2">
      <RoomIdField />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex items-center gap-2">
        <Input
          key={`${state.added ?? 0}|${state.values?.label ?? ""}`}
          name="label"
          aria-label="New name"
          placeholder="New name"
          defaultValue={state.values?.label ?? ""}
          maxLength={FLEET_OPTION_LABEL_MAX}
          required
          aria-invalid={error ? true : undefined}
          className="flex-1"
        />
        <SubmitButton size="sm">Add</SubmitButton>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
      <FormAlert state={state} fields={FIELDS} />
    </form>
  );
}

type Entry = { value: string; label: string; option: Option | null };

/** Moves the item at `from` to the place of `to`. */
function moved<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

/**
 * One list's live names in the room's order: a drag handle (native drag and drop), Move up and
 * Move down for the keyboard, "Shown in forms" on the built-in names, and one Save order that
 * sends the whole list (0045). The editor restarts (key) whenever the saved names change.
 */
function OrderedList({ kind, entries, hiddenInit, readOnly }: { kind: FleetOptionKind; entries: readonly Entry[]; hiddenInit: readonly string[]; readOnly: boolean }) {
  const [order, setOrder] = useState(() => entries.map((e) => e.value));
  const [hidden, setHidden] = useState<readonly string[]>(hiddenInit);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [state, action] = useFormAction(saveFleetListLayout, {}, FORM_STATE_REFUSAL);
  const byValue = new Map(entries.map((e) => [e.value, e]));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const dirty = !same(order, entries.map((e) => e.value)) || !same([...hidden].sort(), [...hiddenInit].sort());
  const go = (from: number, to: number) => setOrder((o) => moved(o, from, to));
  return (
    <>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
        {order.map((value, i) => {
          const e = byValue.get(value)!;
          const row = e.option;
          return (
            <li
              key={value}
              onDragOver={readOnly ? undefined : (ev) => ev.preventDefault()}
              onDrop={
                readOnly
                  ? undefined
                  : (ev) => {
                      ev.preventDefault();
                      if (dragFrom !== null) go(dragFrom, i);
                      setDragFrom(null);
                    }
              }
              className="flex items-start gap-2"
            >
              {readOnly ? null : (
                <span
                  aria-hidden="true"
                  draggable
                  onDragStart={() => setDragFrom(i)}
                  onDragEnd={() => setDragFrom(null)}
                  className="cursor-grab select-none py-1.5 text-muted"
                >
                  ⠿
                </span>
              )}
              <div className="min-w-0 flex-1">
                {row ? (
                  <ul className="m-0 list-none p-0">
                    <LiveRow option={row} readOnly={readOnly} />
                  </ul>
                ) : (
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="flex-1">{e.label}</span>
                    <Pill tone="neutral">Built in</Pill>
                    {readOnly ? null : (
                      <label className="flex items-center gap-1 text-secondary">
                        <input
                          type="checkbox"
                          checked={!hidden.includes(value)}
                          onChange={(ev) => setHidden((h) => (ev.target.checked ? h.filter((x) => x !== value) : [...h, value]))}
                        />
                        Shown in forms
                      </label>
                    )}
                  </div>
                )}
              </div>
              {readOnly ? null : (
                <span className="flex gap-1 py-1">
                  <button type="button" aria-label={`Move up ${e.label}`} disabled={i === 0} onClick={() => go(i, i - 1)} className="px-1 disabled:opacity-40">
                    ↑
                  </button>
                  <button type="button" aria-label={`Move down ${e.label}`} disabled={i === order.length - 1} onClick={() => go(i, i + 1)} className="px-1 disabled:opacity-40">
                    ↓
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {readOnly ? null : (
        <form action={action} noValidate aria-label={`Save order of ${kind.replace("_", " ")} list`} className="flex flex-col gap-1 pt-2">
          <RoomIdField />
          <input type="hidden" name="kind" value={kind} />
          {order.map((v) => (
            <input key={v} type="hidden" name="entry" value={v} />
          ))}
          {hidden.filter((h) => order.includes(h)).map((h) => (
            <input key={h} type="hidden" name="hidden" value={h} />
          ))}
          <div>
            <SubmitButton variant="secondary" size="sm" blocked={!dirty}>
              Save order
            </SubmitButton>
          </div>
          <FormAlert state={state} fields={[]} />
        </form>
      )}
    </>
  );
}

/**
 * Settings › Fleet lists (0032, 0045): per list, the built-in names and the room's own names in the
 * room's order (drag, or Move up and Move down), with "Shown in forms" on the built-in ones, rename
 * and archive on the room's own, the archived ones with restore, and a field to add one. The pickers
 * of the truck and trailer forms follow this order and leave out the hidden built-in names.
 */
export function FleetLists({ options, layouts = { trailer_type: [], ownership: [] }, readOnly }: { options: readonly Option[]; layouts?: Record<FleetOptionKind, FleetListLayout>; readOnly: boolean }) {
  return (
    <div className="flex flex-col gap-8">
      {FLEET_OPTION_KINDS.map((k, i) => {
        const own = options.filter((o) => o.kind === k.value);
        const live = own.filter((o) => o.archived_at === null);
        const archived = own.filter((o) => o.archived_at !== null);
        const layout = layouts[k.value];
        const all: Entry[] = [
          ...(k.presets as readonly { value: string; label: string }[]).map((p) => ({ value: p.value, label: p.label, option: null })),
          ...live.map((o) => ({ value: optionChoice(o.id), label: o.label, option: o })),
        ];
        const entries = orderByLayout(all, layout);
        const hiddenInit = layout.filter((l) => l.hidden && entries.some((e) => e.value === l.entry)).map((l) => l.entry);
        const editorKey = `${entries.map((e) => `${e.value}:${e.option?.updated_at ?? ""}`).join("|")}#${hiddenInit.join(",")}`;
        return (
          <section key={k.value} aria-labelledby={`fleet-${k.value}`} className={i > 0 ? "flex flex-col gap-2 border-t border-line pt-6" : "flex flex-col gap-2"}>
            <h2 id={`fleet-${k.value}`} className="m-0 text-title font-semibold">
              {k.label}
            </h2>
            <OrderedList key={editorKey} kind={k.value} entries={entries} hiddenInit={hiddenInit} readOnly={readOnly} />
            {readOnly ? null : <AddRow kind={k.value} title={k.label} />}
            {archived.length > 0 ? (
              <>
                <h3 className="m-0 pt-2 text-secondary font-semibold text-muted">Archived</h3>
                <ul className="m-0 flex list-none flex-col p-0">
                  {archived.map((o) => (
                    <ArchivedRow key={o.id} option={o} readOnly={readOnly} />
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
