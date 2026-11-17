import type { InputHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/** The label wraps the input, so no `for`/default `id` is needed: same-name checkboxes (a multi-value group) stay independent. */
export function Checkbox({ label, className, ...rest }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    // Phone (docs/mobile.md): the whole label is a 44px row and the box is larger.
    <label className={cx("inline-flex cursor-pointer items-center gap-2 text-text max-md:min-h-11 max-md:gap-3", className)}>
      <input type="checkbox" className="size-3.5 flex-none cursor-pointer accent-[var(--btn-bg)] max-md:size-5" {...rest} />
      <span>{label}</span>
    </label>
  );
}
