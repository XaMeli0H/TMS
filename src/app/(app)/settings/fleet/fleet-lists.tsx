"use client";

import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { saveFleetOption, setFleetOptionArchived } from "@/lib/actions/fleet-options";
import { FLEET_OPTION_KINDS, FLEET_OPTION_LABEL_MAX, type FleetOptionKind } from "@/lib/fleet/options";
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

/**
 * Settings › Fleet lists (0032): per list, the built-in names (read-only),
 * then the room's own names with rename and archive, the archived ones with
 * restore, and a field to add one. The pickers of the truck and trailer forms
 * show the built-in names first, then the room's live ones.
 */
export function FleetLists({ options, readOnly }: { options: readonly Option[]; readOnly: boolean }) {
  return (
    <div className="flex flex-col gap-8">
      {FLEET_OPTION_KINDS.map((k, i) => {
        const own = options.filter((o) => o.kind === k.value);
        const live = own.filter((o) => o.archived_at === null);
        const archived = own.filter((o) => o.archived_at !== null);
        return (
          <section key={k.value} aria-labelledby={`fleet-${k.value}`} className={i > 0 ? "flex flex-col gap-2 border-t border-line pt-6" : "flex flex-col gap-2"}>
            <h2 id={`fleet-${k.value}`} className="m-0 text-title font-semibold">
              {k.label}
            </h2>
            <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
              {k.presets.map((p) => (
                <li key={p.value} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1">{p.label}</span>
                  <Pill tone="neutral">Built in</Pill>
                </li>
              ))}
              {live.map((o) => (
                <LiveRow key={o.id} option={o} readOnly={readOnly} />
              ))}
            </ul>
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
