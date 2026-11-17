import type { InputHTMLAttributes } from "react";
import { cx } from "./cx";

/**
 * Every text field's look. Phone (docs/mobile.md): at least 44px tall and 16px text, so iOS does not
 * zoom into a focused field (zoom itself stays allowed).
 */
export const FIELD_CLASS =
  "w-full rounded-control border border-line bg-raised px-2.5 py-1.5 text-text placeholder:text-muted disabled:opacity-60 aria-[invalid=true]:border-bad max-md:min-h-11 max-md:text-base";

type Props = InputHTMLAttributes<HTMLInputElement>;

/**
 * The phone keyboard and autofill for a field whose kind is known (docs/mobile.md), where the
 * caller has not chosen: email and tel fields get their keyboard; a number field (inputMode decimal
 * or numeric) gets no autofill and a "done" key. The caller's own props always win.
 */
export function phoneHints(p: Pick<Props, "type" | "inputMode" | "autoComplete" | "enterKeyHint" | "autoCapitalize" | "spellCheck">): Partial<Props> {
  const out: Partial<Props> = {};
  if (p.type === "email") {
    out.inputMode = "email";
    out.autoCapitalize = "none";
    out.spellCheck = false;
  } else if (p.type === "tel") {
    out.inputMode = "tel";
  } else if (p.inputMode === "decimal" || p.inputMode === "numeric") {
    out.autoComplete = "off";
    out.enterKeyHint = "done";
  }
  return out;
}

/** Text-like input. `id` defaults to `name`, so a surrounding <Field name="..."> label points at it. */
export function Input({ className, id, name, ...rest }: Props) {
  return <input id={id ?? name} name={name} className={cx(FIELD_CLASS, className)} {...phoneHints(rest)} {...rest} />;
}
