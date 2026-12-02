"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DIALOG_FOOTER } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { setActualMiles } from "@/lib/actions/loads";
import { fieldError, FormAlert, LoadFormIds, useLoadAction } from "./form-state";

const FIELDS = ["actual_loaded_mi", "actual_empty_mi"] as const;
const shown = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

/**
 * The typed actual miles (`?actual=1`, spec 2026-12-01, decision 359): a typed
 * value is kept as typed and the odometer never overwrites it; both empty
 * returns the load to the odometer.
 */
export function ActualMilesDialog(p: { loadId: string; loadNumber: string; updatedAt: string; loaded: number | null; empty: number | null; closeHref: string; returnTo: string }) {
  const { state, formAction, version } = useLoadAction(setActualMiles, p.updatedAt);
  const value = (name: (typeof FIELDS)[number], stored: number | null) => state.values?.[name] ?? shown(stored);
  return (
    <Dialog open title={`Actual miles of load ${p.loadNumber}`} closeHref={p.closeHref}>
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <LoadFormIds loadId={p.loadId} version={version} returnTo={p.returnTo} />
        <FormAlert state={state} fields={FIELDS} />
        <p className="m-0 text-secondary text-text2">Leave both empty to take them from the truck&apos;s odometer.</p>
        <div key={JSON.stringify(state.values ?? null)} className="grid grid-cols-2 gap-3">
          <Field label="Loaded miles" name="actual_loaded_mi" error={fieldError(state, "actual_loaded_mi")}>
            <Input name="actual_loaded_mi" inputMode="decimal" defaultValue={value("actual_loaded_mi", p.loaded)} />
          </Field>
          <Field label="Empty miles" name="actual_empty_mi" error={fieldError(state, "actual_empty_mi")}>
            <Input name="actual_empty_mi" inputMode="decimal" defaultValue={value("actual_empty_mi", p.empty)} />
          </Field>
        </div>
        <div className={DIALOG_FOOTER}>
          <Link href={p.closeHref} scroll={false} className={buttonClass("secondary")}>
            Cancel
          </Link>
          <SubmitButton>Save</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
