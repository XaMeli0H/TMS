"use client";

import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";

/** A small row button of the load form's editors (move up, move down, remove); never a submit button. */
export function IconButton({ label, icon, className, ...rest }: { label: string; icon: "up" | "down" | "x"; disabled?: boolean; onClick: () => void; className?: string; "data-move"?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx("inline-flex rounded-small border border-line bg-raised p-1.5 text-text2 max-md:size-11 max-md:items-center max-md:justify-center hover:bg-hover hover:text-text disabled:opacity-40 disabled:pointer-events-none", className)}
      {...rest}
    >
      <Icon name={icon === "x" ? "x" : "chevron-down"} className={icon === "up" ? "rotate-180" : undefined} />
    </button>
  );
}
