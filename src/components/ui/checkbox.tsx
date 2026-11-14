import type { InputHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/** The label wraps the input, so no `for`/default `id` is needed: same-name checkboxes (a multi-value group) stay independent. */
export function Checkbox({ label, className, ...rest }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className={cx("inline-flex cursor-pointer items-center gap-2 text-text", className)}>
      <input type="checkbox" className="size-3.5 flex-none cursor-pointer accent-[var(--btn-bg)]" {...rest} />
      <span>{label}</span>
    </label>
  );
}
