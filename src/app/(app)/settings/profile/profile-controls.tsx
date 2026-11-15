"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Spinner } from "@/components/ui/spinner";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { errorCode } from "@/lib/actions/action-error";
import { setTheme, updateProfile } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import type { RefusalOptions } from "@/lib/forms/refusal";
import { parseThemeChoice, type ThemeChoice } from "@/lib/theme/theme";

/** The action's answer, plus the posted name after a failed save (React resets the form after its action). */
type ProfileState = { error?: string; saved?: boolean; posted?: string } | undefined;

const posted = (form: FormData) => String(form.get("full_name") ?? "");

/** A refused guard (signed out meanwhile) or a refused name: the sentence under the field, the typed name kept (B1). */
const PROFILE_REFUSAL: RefusalOptions<ProfileState> = {
  refused: (code, form) => ({ error: errorMessage(code), posted: posted(form) }),
  keep: (next, form) => (next?.error ? { ...next, posted: posted(form) } : next),
};

export function ProfileForm({ fullName, email }: { fullName: string; email: string }) {
  const [state, action] = useFormAction<ProfileState>(updateProfile, undefined, PROFILE_REFUSAL);
  const value = state?.posted ?? fullName;
  return (
    <form action={action} className="flex flex-col gap-3">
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
