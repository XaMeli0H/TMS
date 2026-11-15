import type { InputHTMLAttributes } from "react";
import { cx } from "./cx";

export const FIELD_CLASS = "w-full rounded-control border border-line bg-raised px-2.5 py-1.5 text-text placeholder:text-muted disabled:opacity-60 aria-[invalid=true]:border-bad";

/** Text-like input. `id` defaults to `name`, so a surrounding <Field name="..."> label points at it. */
export function Input({ className, id, name, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input id={id ?? name} name={name} className={cx(FIELD_CLASS, className)} {...rest} />;
}
