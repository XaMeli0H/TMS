"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useState, useSyncExternalStore } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { errorCode } from "@/lib/actions/action-error";
import { setInitialPassword, type SetPasswordState } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/errors/messages";
import { isUsTimezone } from "@/lib/format/datetime";
import { initialTimezone } from "@/lib/shell/timezone";

type State = SetPasswordState;

/** The action throws ActionError("link_expired") on a stale session: show it in the form instead of an error page. */
async function submit(prev: State, form: FormData): Promise<State> {
  try {
    return await setInitialPassword(prev, form);
  } catch (e) {
    unstable_rethrow(e);
    return { error: errorMessage(errorCode(e)) };
  }
}

const noSubscribe = () => () => {};
/** The browser's own zone ("America/Chicago"); null on the server and where Intl cannot tell. */
function browserZone(): string | null {
  try {
    // The device's own zone is what is asked here, so `timeZone: undefined` on purpose
    // (src/lib/qa/utc-dates.test.ts: every Intl date formatter states its zone).
    return new Intl.DateTimeFormat("en-US", { timeZone: undefined }).resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/**
 * New password, repeated, and "Your time zone": preselected with a zone the
 * person already saved, else the browser's when it is one of the allowed
 * zones, else the room's (`roomZone`). One submit saves both; the zone is
 * written only after the password is set.
 */
export function SetPasswordForm({
  email,
  roomZone,
  saved = null,
  zones,
}: {
  email: string;
  roomZone: string;
  saved?: string | null;
  zones: { value: string; label: string }[];
}) {
  const [state, action] = useActionState(submit, undefined);
  const browser = useSyncExternalStore(noSubscribe, browserZone, () => null);
  const [picked, setPicked] = useState<string | null>(null);
  const zone = picked ?? (isUsTimezone(saved) ? saved : initialTimezone(browser, roomZone));
  return (
    <form action={action} className="flex flex-col gap-3">
      {/* Lets a password manager file the new password under the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      {state?.error ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {state.error}
        </p>
      ) : null}
      <Field label="New password" name="password" hint="At least 10 characters. Very long passwords are not accepted.">
        <Input name="password" type="password" autoComplete="new-password" required minLength={10} autoFocus />
      </Field>
      <Field label="Repeat password" name="confirm">
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="Your time zone" name="timezone" hint="Times like created and last changed are shown in this zone. You can change it later." error={state?.fieldErrors?.timezone}>
        <Select name="timezone" value={zone} onChange={(e) => setPicked(e.target.value)}>
          {zones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-1 flex flex-col [&>button]:w-full">
        <SubmitButton>Set password</SubmitButton>
      </div>
    </form>
  );
}
