import type { TextareaHTMLAttributes } from "react";
import { cx } from "./cx";
import { FIELD_CLASS } from "./input";

export function Textarea({ className, id, name, rows = 3, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea id={id ?? name} name={name} rows={rows} className={cx(FIELD_CLASS, "resize-y", className)} {...rest} />;
}
