# Date field (MM/DD/YYYY): how KEPwise did it

Owner decisions 277 (after the dispatchers block) and 278 (do it the KEPwise way). The owner pasted the description below on 2026-11-30. TMS adapts it to MM/DD/YYYY: use `/` as the separator, and change the group order in the regexes and in `isoToDateText`.

## Why not a plain `<input type="date">`

The browser takes the placeholder ("дд.мм.гггг") and the order of the date parts from ITS OWN language, not the app's, and no dictionary fixes that. On iPhone the system calendar opens only when the user taps the `type="date"` input itself; `showPicker()` on a hidden input does not open it on iOS. No third-party libraries (no react-day-picker): everything is our own code.

## Three parts

### 1. Text helpers (pure, tested). KEPwise source, DD.MM.YYYY

```ts
/** ISO "YYYY-MM-DD" → "DD.MM.YYYY"; anything else → "". */
export function isoToDateText(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
}

/** Text → ISO. Empty → ""; a real date → ISO; unfinished or 31.02 → null. */
export function dateTextToIso(text: string): string | null {
  const s = text.trim();
  if (s === "") return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (!iso && !dmy) return null;
  const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : [+dmy![3], +dmy![2], +dmy![1]];
  const date = new Date(Date.UTC(y, m - 1, d));
  // A year < 1000 means the person is still typing; Date.UTC would move 0–99 into the 1900s.
  if (y < 1000 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Mask: digits fall into "DD.MM.YYYY" on their own; no trailing separator, or it can't be erased. */
export function maskDateText(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isoToDateText(s);
  const clean = s.replace(/[^\d.]/g, "");
  const parts = clean.split(".");
  if (parts.length > 1 && parts.length <= 3 && parts[0].length <= 2 && (parts[1] ?? "").length <= 2 && (parts[2] ?? "").length <= 4) return clean;
  const d = clean.replace(/\./g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join(".");
}
```

### 2. `DateField`

A `<span class="relative">` wrapper holding:
- the visible `<input type="text" inputMode="numeric" autoComplete="off">`, whose placeholder comes from the app's dictionary;
- a hidden real `<input type="date">` (opacity-0, pointer-events-none, 1×1 px, `tabIndex={-1}`, `aria-hidden`). It carries `name`, `form`, `min`, `max`, `value`/`defaultValue` in ISO, and the parent's `onChange`. Forms, server and tests stay unchanged, because YYYY-MM-DD still goes out;
- a calendar icon button on the right, `type="button"`.

Pass text into the hidden input so React sees the change:

```ts
function setNativeValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
```

### 3. Own calendar `DatePicker`

- Opens from the icon.
- The week starts on Monday in KEPwise. For TMS (US) a Sunday start is the builder's call.
- Today has an outline. Tapping a day picks it and closes the calendar.
- There is a years grid. An optional field also has "Clear".
- On a phone it is a bottom sheet. On desktop it is a popover under the field that flips above when there is no room below and stays on screen. The position is recomputed on resize and scroll (capture).
- It renders through `createPortal` into body. Otherwise a container with backdrop-filter or transform becomes the reference for `position: fixed`.
- It opens on the current value, or else on today, clamped to min/max.

## Pitfalls already hit (must handle)

- Emit only a whole date or an explicit clear. Half-typed text (05.10.202) must NOT become "empty" in the parent, or forms that save in onChange wipe the date. The flow in onText is: mask, setText, then emit only if `dateTextToIso(next) !== null`.
- A `fromText` ref: while the value comes from typing, the hidden input's handler must not rewrite the text.
- When the value changes from outside, update the text. Compare with the previous value during render, and rewrite only when the text doesn't already match.
- Uncontrolled form reset (for example after a server action): listen for `reset` on `el.form` and copy the hidden value back to the text in `setTimeout(0)`.
- On blur with a half-typed date, restore the previous text from the hidden input; do not complete the year for the person.
- Validation: call `setCustomValidity` on the visible input with "invalid date", "before min" or "after max". Out of range shows a red border, with the reason in `title`.
- After picking in the calendar: set the text, emit, close, and focus the ICON, not the text (on iPhone the text would raise the keyboard).
- No icon when disabled or readOnly.

## Tests to write

- digits typed without separators;
- an ISO paste;
- 02/31 → null;
- a half-typed date does not wipe the saved value;
- an outside value change updates the text;
- a form reset;
- blur with a half-typed date restores the previous text.

KEPwise also has a from–to pair with a shaded range and holiday highlighting. Ask the owner if TMS needs them.

## TMS scope

33 inputs (`type="date"` and `datetime-local`) in 20 components. Run `grep -rn 'type="date"\|type="datetime-local"' src`. `datetime-local` (stops, status dialogs) needs a date+time variant; decide when building.
