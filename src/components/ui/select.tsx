import type { SelectHTMLAttributes } from "react";
import { cx } from "./cx";
import { FIELD_CLASS } from "./input";
import { Icon } from "./icon";

export function Select({ className, id, name, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block">
      <select id={id ?? name} name={name} className={cx(FIELD_CLASS, "appearance-none pr-8", className)} {...rest}>
        {children}
      </select>
      <Icon name="chevron-down" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  );
}
