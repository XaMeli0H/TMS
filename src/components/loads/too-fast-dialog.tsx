"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorMessage } from "@/lib/errors/messages";
import { utcToZonedLocal } from "@/lib/format/datetime";
import { stepTimeMessage, zoneLabel } from "@/lib/loads/card";
import { parseTooFast, tooFastQuestion } from "@/lib/loads/status-machine";
import type { FormState } from "@/lib/masterdata/form";
import { LoadFormIds } from "./form-state";

/**
 * Whether the last answer of a step form is the too-fast question (decision
 * 12: step_too_fast) or a refusal of the time confirmed in it (the person may
 * correct it there).
 */
export function asksTooFast(state: FormState): boolean {
  const code = state.fieldErrors?.at_local;
  return code !== undefined && (code === "step_too_fast" || state.values?.confirm_time === "1");
}

/**
 * The too-fast question (decision 12): "This is 12 min after the departure
 * from … for a 380-mile leg. Use the real time?" with the step's time,
 * prefilled with now in the stop's zone (as the manual-time field), and
 * "Save with this time" / "Cancel". Saving posts the time with
 * confirm_time=1: advance_load then stores it (its time rules still apply and
 * may refuse it here) and marks the event "time confirmed". Not a URL dialog:
 * Cancel and Escape just close it.
 */
export function TooFastDialog({
  state,
  formAction,
  loadId,
  version,
  returnTo,
  onCancel,
}: {
  state: FormState;
  formAction: (form: FormData) => void;
  loadId: string;
  version: string;
  returnTo: string;
  onCancel: () => void;
}) {
  const v = state.values ?? {};
  const zone = v.at_zone || "America/Chicago";
  const t = parseTooFast(v.too_fast);
  // The question of the first answer stays while the person corrects a refused time.
  const [question] = useState(() => (t ? tooFastQuestion(t) : errorMessage("step_too_fast")));
  const [local, setLocal] = useState(() => (v.confirm_time === "1" && v.at_local ? v.at_local : utcToZonedLocal(new Date().toISOString(), zone)));
  const code = state.fieldErrors?.at_local;
  const error = code === undefined || code === "step_too_fast" ? undefined : stepTimeMessage(code, v.at_limit, zone);
  return (
    <Dialog open title="Confirm the time" onClose={onCancel}>
      <form action={formAction} noValidate className="flex flex-col gap-3">
        <LoadFormIds loadId={loadId} version={version} returnTo={returnTo} />
        <input type="hidden" name="confirm_time" value="1" />
        <input type="hidden" name="at_tz" value={zone} />
        <input type="hidden" name="too_fast" value={v.too_fast ?? ""} />
        <input type="hidden" name="at_zone" value={zone} />
        <p className="m-0 text-text2">{question}</p>
        <Field label={`Time (${zoneLabel(zone)})`} name="too-fast-at" error={error}>
          <Input id="too-fast-at" type="datetime-local" name="at_local" value={local} onChange={(e) => setLocal(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <SubmitButton>Save with this time</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
