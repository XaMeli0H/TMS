"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/segmented";
import { Spinner } from "@/components/ui/spinner";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction, type FormActionOptions } from "@/components/ui/use-form-action";
import { errorCode } from "@/lib/actions/action-error";
import { changePassword, type ChangePasswordState } from "@/lib/actions/auth";
import { setTheme, setTimezone, updateProfile } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import { MIN_PASSWORD } from "@/lib/auth/password";
import type { TimezoneOption } from "@/lib/shell/timezone";
import { parseThemeChoice, type ThemeChoice } from "@/lib/theme/theme";

/** The action's answer, plus the posted name after a failed save (React resets the form after its action). */
type ProfileState = { error?: string; saved?: boolean; posted?: string } | undefined;

const posted = (form: FormData) => String(form.get("full_name") ?? "");

/**
 * A refused guard (signed out meanwhile) or a refused name: the sentence under the field, the typed name kept (B1).
 * An edit after an answer drops its message and "Saved" (ACC-7); the posted name stays, as it keys the input.
 */
const PROFILE_REFUSAL: FormActionOptions<ProfileState> = {
  refused: (code, form) => ({ error: errorMessage(code), posted: posted(form) }),
  keep: (next, form) => (next?.error ? { ...next, posted: posted(form) } : next),
  clearOnEdit: (s) => (s ? { posted: s.posted } : s),
};

export function ProfileForm({ fullName, email }: { fullName: string; email: string }) {
  const [state, action, , onEdit] = useFormAction<ProfileState>(updateProfile, undefined, PROFILE_REFUSAL);
  const value = state?.posted ?? fullName;
  return (
    <form action={action} onChange={onEdit} className="flex flex-col gap-3">
      <Field label="Full name" name="full_name" error={state?.error}>
        {/* Keyed by the name shown: after the action revalidates, the new value replaces the old default; after a failed save the typed one stays. */}
        <Input key={value} name="full_name" defaultValue={value} autoComplete="name" maxLength={120} required />
      </Field>
      <div className="flex flex-col gap-1">
        <span className="font-medium text-text2">Email</span>
        <span className="text-text">{email}</span>
      </div>
      <div className="flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        {state?.saved ? (
          <span role="status" className="text-secondary text-ok">
            Saved
          </span>
        ) : null}
      </div>
    </form>
  );
}

/**
 * A refused guard (signed out meanwhile): the sentence on the form. No password is ever kept in state.
 * Typing in any field after an answer drops the answer (ACC-7): a next try the browser blocks
 * (minlength) must not leave "The passwords do not match." under the form.
 */
const PASSWORD_REFUSAL: FormActionOptions<ChangePasswordState> = {
  refused: (code) => ({ error: errorMessage(code) }),
  clearOnEdit: () => undefined,
};

/**
 * Current, new and repeated password. React clears the fields after every
 * answer, so a typed password never outlives the request; the server checks
 * the current one and answers with sentences only.
 */
export function PasswordForm({ email }: { email: string }) {
  const [state, action, , onEdit] = useFormAction<ChangePasswordState>(changePassword, undefined, PASSWORD_REFUSAL);
  const errors = state?.fieldErrors;
  return (
    <form action={action} onChange={onEdit} className="flex flex-col gap-3">
      {/* Lets a password manager file the new password under the right account. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      {state?.error ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {state.error}
        </p>
      ) : null}
      <Field label="Current password" name="current_password" error={errors?.current}>
        <Input name="current_password" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="New password" name="password" error={errors?.password} hint={`At least ${MIN_PASSWORD} characters. Very long passwords are not accepted.`}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} />
      </Field>
      <Field label="Confirm new password" name="confirm" error={errors?.confirm}>
        <Input name="confirm" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} />
      </Field>
      <div className="flex items-center gap-3">
        <SubmitButton>Change password</SubmitButton>
        {state?.changed ? (
          <span role="status" className="text-secondary text-ok">
            Password changed.
          </span>
        ) : null}
      </div>
    </form>
  );
}

const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Applies at once: the action writes the profile and the cookie, and the server re-renders <html data-theme>. */
export function ThemePicker({ value }: { value: ThemeChoice }) {
  const [choice, setChoice] = useState<ThemeChoice>(value);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const change = (v: string) => {
    const next = parseThemeChoice(v);
    const previous = choice;
    setChoice(next);
    setError(null);
    start(async () => {
      try {
        await setTheme(next);
      } catch (e) {
        unstable_rethrow(e);
        setChoice(previous);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2.5">
        <Segmented name="theme" label="Theme" options={THEMES} value={choice} onChange={change} />
        {pending ? <Spinner label="Saving" /> : null}
      </div>
      <p className="m-0 text-secondary text-muted">System follows your computer&apos;s light or dark setting.</p>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The select's value of "Same as company" (profiles.timezone = null). */
const COMPANY = "";

/**
 * Settings › Profile: the zone event times are shown in. Applies at once, like
 * the theme: the action saves the profile and every screen re-renders.
 * `options` come from timezoneMenuModel ("Same as company (Central)" first).
 */
export function TimezonePicker({ value, options }: { value: string | null; options: TimezoneOption[] }) {
  const [choice, setChoice] = useState<string>(value ?? COMPANY);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const change = (next: string) => {
    const previous = choice;
    setChoice(next);
    setError(null);
    start(async () => {
      try {
        await setTimezone(next === COMPANY ? null : next);
      } catch (e) {
        unstable_rethrow(e);
        setChoice(previous);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <Field label="Time zone" name="timezone" hint="Created, changed and other event times are shown in this zone. Stop times stay in each place's zone; pay weeks and reports stay in the company's.">
            <Select name="timezone" value={choice} onChange={(e) => change(e.target.value)} disabled={pending}>
              {options.map((o) => (
                <option key={o.value ?? COMPANY} value={o.value ?? COMPANY}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {pending ? <Spinner label="Saving" /> : null}
      </div>
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
