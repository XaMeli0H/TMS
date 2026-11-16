"use client";

import { fieldError, FormAlert } from "@/components/loads/form-state";
import { RoomIdField } from "@/components/shell/room-scope";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { saveQboItemNames } from "@/lib/actions/accounting";
import { QBO_DEFAULT_ITEM_NAMES, QBO_LINE_KINDS, QBO_MAX_NAME, qboItemField } from "@/lib/accounting/qbo";
import { CHARGE_KINDS } from "@/lib/loads/model";
import { FORM_STATE_REFUSAL, type RefusalOptions } from "@/lib/forms/refusal";
import type { FormState } from "@/lib/masterdata/form";
import type { ChargeKind } from "@/types/database";

type Stored = { qbo_item_names: Partial<Record<ChargeKind, string>> | null; updated_at: string };
type State = FormState & { done?: boolean };

const FIELDS = QBO_LINE_KINDS.map(qboItemField);

async function save(prev: State, form: FormData): Promise<State> {
  const next = await saveQboItemNames(prev, form);
  return { ...next, done: !next.error && !next.fieldErrors };
}

/**
 * The QuickBooks product/service name of each kind of invoice line, used in
 * the QuickBooks file of the Accounting screen (admin edit; read-only
 * otherwise). An empty field uses the default name shown as its placeholder.
 * Posts the settings row's version, like the form above it.
 */
export function QboItemNamesForm({ settings, readOnly }: { settings: Stored | null; readOnly: boolean }) {
  const [state, action] = useFormAction<State>(save, {}, FORM_STATE_REFUSAL as RefusalOptions<State>);
  const v = (k: ChargeKind) => state.values?.[qboItemField(k)] ?? settings?.qbo_item_names?.[k] ?? "";
  return (
    <form action={action} noValidate aria-label="QuickBooks item names" className="flex flex-col gap-3">
      <h2 className="m-0 text-title font-semibold">QuickBooks item names</h2>
      <p className="m-0 text-secondary text-muted">
        The product or service each invoice line goes to in the QuickBooks file. Each name must match a product or service in QuickBooks exactly; an unknown name
        is imported as the generic item. Leave a field empty for the name shown.
      </p>
      <RoomIdField />
      <input type="hidden" name="updated_at" value={settings?.updated_at ?? ""} />
      <FormAlert state={state} fields={FIELDS} />
      <div key={`${settings?.updated_at ?? ""}|${JSON.stringify(state.values ?? null)}`} className="flex flex-col gap-3">
        {CHARGE_KINDS.map((c) => (
          <Field key={c.value} label={c.label} name={qboItemField(c.value)} error={fieldError(state, qboItemField(c.value))}>
            <Input name={qboItemField(c.value)} maxLength={QBO_MAX_NAME} placeholder={QBO_DEFAULT_ITEM_NAMES[c.value]} defaultValue={v(c.value)} disabled={readOnly} />
          </Field>
        ))}
      </div>
      {readOnly ? null : (
        <div className="flex items-center gap-3">
          <SubmitButton>Save item names</SubmitButton>
          {state.done ? (
            <span role="status" className="text-secondary text-ok">
              Saved
            </span>
          ) : null}
        </div>
      )}
    </form>
  );
}
