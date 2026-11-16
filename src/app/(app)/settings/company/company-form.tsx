"use client";

import { unstable_rethrow } from "next/navigation";
import { useState } from "react";
import { RoomIdField } from "@/components/shell/room-scope";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { errorCode } from "@/lib/actions/action-error";
import { updateOrganization, type UpdateOrganizationResult } from "@/lib/actions/organization";
import { errorMessage } from "@/lib/errors/messages";
import { numberedRefusal } from "@/lib/forms/refusal";
import { US_TIMEZONES } from "@/lib/format/datetime";

type State = (UpdateOrganizationResult & { round: number }) | undefined;

/** Numbered results: React resets the form after each action, and the select is re-keyed by `round` to show its state again. */
async function submit(prev: State, form: FormData): Promise<State> {
  const round = (prev?.round ?? 0) + 1;
  try {
    return { ...(await updateOrganization(undefined, form)), round };
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorMessage(errorCode(e)), round };
  }
}

/** Company name and time zone. Controlled, so a failed save keeps what was typed. Read-only without admin: edit. */
/** `updatedAt`: the room's version when the page was rendered; posted, so a concurrent change is not overwritten. */
export function CompanyForm({ name, timezone, updatedAt, readOnly }: { name: string; timezone: string; updatedAt: string; readOnly: boolean }) {
  // An edit after an answer drops its message and "Saved" (ACC-7: the name's browser check can block the next submit); `round` stays, it keys the select.
  const [state, action, , onEdit] = useFormAction(submit, undefined, { ...numberedRefusal<State>(errorMessage), clearOnEdit: (s) => (s ? { round: s.round } : s) });
  const [value, setValue] = useState(name);
  const [zone, setZone] = useState(timezone);
  const general = state?.error && !state.field ? state.error : undefined;

  return (
    <form action={action} onChange={onEdit} className="flex flex-col gap-3">
      <RoomIdField />
      <input type="hidden" name="updated_at" value={updatedAt} />
      {general ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {general}
        </p>
      ) : null}
      <Field label="Company name" name="name" error={state?.field === "name" ? state.error : undefined}>
        <Input name="name" autoComplete="organization" required maxLength={120} value={value} onChange={(e) => setValue(e.target.value)} disabled={readOnly} />
      </Field>
      <Field label="Time zone" name="timezone" hint="Days, pay weeks and reports use this zone. It is also the default zone for times, which each person can change for themselves." error={state?.field === "timezone" ? state.error : undefined}>
        <Select key={state?.round ?? 0} name="timezone" value={zone} onChange={(e) => setZone(e.target.value)} disabled={readOnly}>
          {US_TIMEZONES.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label} ({z.value})
            </option>
          ))}
        </Select>
      </Field>
      {readOnly ? (
        <p className="m-0 text-secondary text-muted">You can view these settings. Ask an admin to change them.</p>
      ) : (
        <div className="flex items-center gap-3">
          <SubmitButton>Save</SubmitButton>
          {state?.saved ? (
            <span role="status" className="text-secondary text-ok">
              Saved
            </span>
          ) : null}
        </div>
      )}
    </form>
  );
}
