"use client";

import { cx } from "./cx";

/** Radio group drawn as a segmented control. Controlled when `onChange` is given, otherwise `value` is the initial choice and the form reads it. */
export function Segmented({
  name,
  options,
  value,
  onChange,
  label,
}: {
  name: string;
  options: { value: string; label: string }[];
  value: string;
  onChange?: (v: string) => void;
  /** Accessible name of the group. */
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-control border border-line bg-raised">
      {options.map((o) => (
        <label key={o.value} className="relative cursor-pointer">
          <input
            type="radio"
            name={name}
            value={o.value}
            className="peer sr-only"
            {...(onChange ? { checked: value === o.value, onChange: () => onChange(o.value) } : { defaultChecked: value === o.value })}
          />
          <span
            className={cx(
              "block px-2.5 py-[5px] font-medium text-text2 hover:bg-hover",
              "peer-checked:bg-hover peer-checked:font-semibold peer-checked:text-text",
              "peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-selbar",
            )}
          >
            {o.label}
          </span>
        </label>
      ))}
    </div>
  );
}
