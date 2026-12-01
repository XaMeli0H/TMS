"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { dateTextToIso, isoToDateText, maskDateText } from "@/lib/format/date-text";
import { cx } from "./cx";
import { DatePicker } from "./date-picker";
import { Icon } from "./icon";
import { FIELD_CLASS } from "./input";

/**
 * A date typed as MM/DD/YYYY in every browser language (docs/superpowers/specs/2026-11-30-date-field-design.md).
 * The visible text input is what people type into and what a <label> points at; a hidden real
 * <input type="date"> carries name/form/min/max and the value in ISO, so forms, server actions and
 * the parent's onChange see exactly what a native date input gave them.
 */
export type DateFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue"> & {
  value?: string;
  defaultValue?: string;
  /** Classes for the visible input (the old input's className). */
  className?: string;
  /** Classes for the wrapper. */
  wrapperClassName?: string;
};

/** Writes into an input the way a person would, so React's onChange runs. */
export function setNativeValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function problem(text: string, min?: string, max?: string): { message: string; range: boolean } {
  const iso = dateTextToIso(text);
  if (iso === null) return { message: "Enter a date as MM/DD/YYYY", range: false };
  if (iso !== "" && min && iso < min) return { message: `Use ${isoToDateText(min)} or later`, range: true };
  if (iso !== "" && max && iso > max) return { message: `Use ${isoToDateText(max)} or earlier`, range: true };
  return { message: "", range: false };
}

export function DateField({
  id,
  name,
  form,
  min,
  max,
  value,
  defaultValue,
  onChange,
  onBlur,
  required,
  disabled,
  readOnly,
  className,
  wrapperClassName,
  placeholder = "MM/DD/YYYY",
  ...rest
}: DateFieldProps) {
  const hiddenRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const iconRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const fromText = useRef(false);
  const controlled = value !== undefined;
  const [text, setText] = useState(() => isoToDateText(controlled ? value : defaultValue));
  // What the calendar opens with, read when it is opened (refs are not read while rendering).
  const [open, setOpen] = useState<{ value: string; anchor: HTMLElement | null } | null>(null);
  const minStr = typeof min === "string" ? min : min === undefined ? undefined : String(min);
  const maxStr = typeof max === "string" ? max : max === undefined ? undefined : String(max);

  // A value changed from outside rewrites the text, unless the text already says that date or is half
  // typed (a clock tick must not wipe what someone is typing; blur shows the new value).
  const [seen, setSeen] = useState(value);
  if (controlled && value !== seen) {
    setSeen(value);
    const typed = dateTextToIso(text);
    if (typed !== null && typed !== value) setText(isoToDateText(value));
  }

  const { message, range } = problem(text, minStr, maxStr);
  useLayoutEffect(() => {
    textRef.current?.setCustomValidity(message);
  }, [message]);

  // An uncontrolled form reset (e.g. after a server action) puts the hidden default back; copy it to the text.
  useEffect(() => {
    const f = hiddenRef.current?.form;
    if (!f) return;
    const onReset = () => setTimeout(() => setText(isoToDateText(hiddenRef.current?.value)), 0);
    f.addEventListener("reset", onReset);
    return () => f.removeEventListener("reset", onReset);
  }, [form]);

  const emit = (iso: string) => {
    // The validity of the text being emitted, set now: a parent that submits from onChange (grid filters)
    // would otherwise meet the message of the previous, half-typed text.
    textRef.current?.setCustomValidity(problem(isoToDateText(iso), minStr, maxStr).message);
    const el = hiddenRef.current;
    if (!el || el.value === iso) return;
    fromText.current = true;
    setNativeValue(el, iso);
    fromText.current = false;
  };

  const onText = (raw: string) => {
    const next = maskDateText(raw);
    setText(next);
    const iso = dateTextToIso(next);
    if (iso !== null) emit(iso);
  };

  const close = useCallback(() => setOpen(null), []);
  const pick = (iso: string) => {
    setText(isoToDateText(iso));
    emit(iso);
    setOpen(null);
    // The icon, not the text: on iPhone focusing the text would raise the keyboard.
    requestAnimationFrame(() => iconRef.current?.focus());
    iconRef.current?.focus();
  };

  const showIcon = !disabled && !readOnly;
  const textId = id ?? name;

  return (
    <span ref={wrapRef} className={cx("relative inline-flex w-full items-center", wrapperClassName)}>
      <input
        {...rest}
        ref={textRef}
        id={textId}
        type="text"
        // As wide as MM/DD/YYYY, like the old date input: a text box is 20 characters, which widened the
        // labels around it and pushed the Planner's Apply onto its own line on a phone.
        size={10}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        placeholder={placeholder}
        value={text}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={rest["aria-invalid"] ?? (range || undefined)}
        title={range ? message : rest.title}
        onChange={(e) => onText(e.target.value)}
        onBlur={(e) => {
          if (dateTextToIso(text) === null) setText(isoToDateText(hiddenRef.current?.value));
          onBlur?.(e);
        }}
        className={cx(FIELD_CLASS, showIcon && "pr-9", className)}
      />
      <input
        ref={hiddenRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        id={textId ? `${textId}-value` : undefined}
        name={name}
        form={form}
        min={min}
        max={max}
        disabled={disabled}
        {...(controlled ? { value } : { defaultValue })}
        onChange={(e) => {
          if (!fromText.current) setText(isoToDateText(e.target.value));
          onChange?.(e);
        }}
        // Not shown at all: the visible text input carries the label and the validity message.
        hidden
      />
      {showIcon && (
        <button
          ref={iconRef}
          type="button"
          aria-label="Open calendar"
          aria-haspopup="dialog"
          aria-expanded={open !== null}
          onClick={() => setOpen((o) => (o ? null : { value: dateTextToIso(text) || hiddenRef.current?.value || "", anchor: wrapRef.current }))}
          className="absolute right-1 inline-flex size-7 items-center justify-center rounded-control text-muted hover:bg-hover max-md:size-9"
        >
          <Icon name="cal" />
        </button>
      )}
      {open && (
        <DatePicker
          value={open.value}
          min={minStr}
          max={maxStr}
          optional={!required}
          anchor={open.anchor}
          onPick={pick}
          onClear={() => pick("")}
          onClose={close}
        />
      )}
    </span>
  );
}
