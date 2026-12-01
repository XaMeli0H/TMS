import { fireEvent } from "@testing-library/react";

/** Test helpers for DateTimeField: `el` is the labelled element (the date text box). */
const box = (el: HTMLElement) => el.closest("[data-date-time]") as HTMLElement;

/** The "YYYY-MM-DDTHH:mm" the field carries (its hidden datetime-local input). */
export const dateTimeValue = (el: HTMLElement) => (box(el).querySelector('input[type="datetime-local"]') as HTMLInputElement).value;

/** Types a "YYYY-MM-DDTHH:mm" value the way a person would: the date, then the time ("" clears). */
export function setDateTime(el: HTMLElement, value: string) {
  const date = box(el).querySelector('input[placeholder="MM/DD/YYYY"]') as HTMLInputElement;
  const time = box(el).querySelector('input[aria-label="Time"]') as HTMLInputElement;
  fireEvent.change(date, { target: { value: value.slice(0, 10) } });
  if (value !== "") fireEvent.change(time, { target: { value: value.slice(11, 16) } });
}
