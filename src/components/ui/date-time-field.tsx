"use client";

import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { hmToTimeText, isoToDateText, timeTextToHm } from "@/lib/format/date-text";
import { cx } from "./cx";
import { DateField, setNativeValue } from "./date-field";
import { FIELD_CLASS } from "./input";

/**
 * A date and a 12-hour time (owner, 2026-11-30), in place of <input type="datetime-local">. A hidden real
 * datetime-local input carries name/form/min/max and "YYYY-MM-DDTHH:mm", so forms and the parent's
 * onChange see what the native input gave them. The value changes only when both parts are whole;
 * clearing the date clears it.
 */
export type DateTimeFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue"> & {
  value?: string;
  defaultValue?: string;
};

const split = (v: string | undefined): { date: string; hm: string } => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(v ?? "");
  return m ? { date: m[1], hm: m[2] } : { date: "", hm: "" };
};

const asText = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

export function DateTimeField({ id, name, form, min, max, value, defaultValue, onChange, onBlur, required, disabled, readOnly, className, autoFocus, ...rest }: DateTimeFieldProps) {
  const hiddenRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const inside = useRef(false);
  const controlled = value !== undefined;
  const initial = split(controlled ? value : defaultValue);
  const [date, setDate] = useState(initial.date);
  const [timeText, setTimeText] = useState(hmToTimeText(initial.hm));
  const minStr = asText(min);
  const maxStr = asText(max);

  const showFrom = (v: string) => {
    const s = split(v);
    setDate(s.date);
    setTimeText(hmToTimeText(s.hm));
  };

  const [seen, setSeen] = useState(value);
  if (controlled && value !== seen) {
    setSeen(value);
    // Half-typed time: leave it (a clock tick must not wipe it); blur shows the new value.
    const hm = timeTextToHm(timeText);
    if (hm !== null && (date && hm ? `${date}T${hm}` : "") !== value) showFrom(value);
  }

  useEffect(() => {
    const f = hiddenRef.current?.form;
    if (!f) return;
    const onReset = () => setTimeout(() => showFrom(hiddenRef.current?.value ?? ""), 0);
    f.addEventListener("reset", onReset);
    return () => f.removeEventListener("reset", onReset);
  }, [form]);

  const emit = (next: string) => {
    const el = hiddenRef.current;
    if (!el || el.value === next) return;
    inside.current = true;
    setNativeValue(el, next);
    inside.current = false;
  };

  const combine = (d: string, text: string) => {
    if (d === "") return emit("");
    const hm = timeTextToHm(text);
    if (hm) emit(`${d}T${hm}`);
  };

  const hm = timeTextToHm(timeText);
  const candidate = date && hm ? `${date}T${hm}` : "";
  const message =
    hm === null
      ? "Enter a time like 9:30 PM"
      : date && hm === ""
        ? "Enter a time"
      : candidate && minStr && candidate < minStr
        ? `Use ${isoToDateText(minStr.slice(0, 10))} ${hmToTimeText(minStr.slice(11, 16))} or later`
        : candidate && maxStr && candidate > maxStr
          ? `Use ${isoToDateText(maxStr.slice(0, 10))} ${hmToTimeText(maxStr.slice(11, 16))} or earlier`
          : "";
  const range = message !== "" && hm !== null;
  useLayoutEffect(() => {
    timeRef.current?.setCustomValidity(message);
  }, [message]);

  return (
    <span data-date-time="" className={cx("relative flex w-full items-center gap-2", className)}>
      <DateField
        {...rest}
        id={id ?? name}
        value={date}
        min={minStr?.slice(0, 10)}
        max={maxStr?.slice(0, 10)}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        autoFocus={autoFocus}
        wrapperClassName="flex-1 min-w-0"
        onChange={(e) => {
          setDate(e.target.value);
          combine(e.target.value, timeText);
        }}
        onBlur={onBlur}
      />
      <input
        ref={timeRef}
        id={id ?? name ? `${id ?? name}-time` : undefined}
        type="text"
        aria-label="Time"
        inputMode="text"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="h:mm AM"
        value={timeText}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={rest["aria-invalid"] ?? (range || undefined)}
        title={range ? message : undefined}
        onChange={(e) => {
          setTimeText(e.target.value);
          combine(date, e.target.value);
        }}
        onBlur={(e) => {
          const typed = timeTextToHm(timeText);
          if (typed) setTimeText(hmToTimeText(typed));
          else if (typed === null) showFrom(hiddenRef.current?.value ?? "");
          onBlur?.(e);
        }}
        className={cx(FIELD_CLASS, "w-28 flex-none")}
      />
      <input
        ref={hiddenRef}
        type="datetime-local"
        tabIndex={-1}
        aria-hidden="true"
        name={name}
        form={form}
        min={min}
        max={max}
        disabled={disabled}
        {...(controlled ? { value } : { defaultValue })}
        onChange={(e) => {
          if (!inside.current) showFrom(e.target.value);
          onChange?.(e);
        }}
        hidden
      />
    </span>
  );
}
