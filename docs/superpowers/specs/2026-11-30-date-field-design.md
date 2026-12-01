# US date and time field (short design)

Owner decisions:
- 277: do this after the dispatchers block.
- 278: build it the KEPwise way. The KEPwise notes are in `2026-11-30-date-field-notes.md`.
- 325: the date format is MM/DD/YYYY.
- 326: all 34 inputs change.
- 2026-11-30, the owner in chat, replacing the HH:MM part of 326: time is 12-hour with AM/PM everywhere, both where it is typed and where it is shown.

## Why

The browser's own date input takes its format from the browser's language, not the app's. A Russian browser shows "дд.мм.гггг", which confuses US users. On iPhone the browser input is also awkward. TMS must show MM/DD/YYYY everywhere.

## Goals

- One `DateField` replaces every `type="date"`: 29 inputs.
- One `DateTimeField` replaces every `type="datetime-local"`: 5 inputs.
  - stops-editor ×2;
  - too-fast-dialog;
  - status-dialog;
  - accident-form.
- Forms, server actions and e2e stay unchanged. The submitted value is still `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, carried by a hidden native input.

## Non-goals

- A from–to range with shading, and holiday highlighting. KEPwise has both. My proposal is not to build them now, because no request asks for them.
- CSV exports keep `2026-11-18 14:00 -05:00`. That is for machines, not people.

## Approaches

- **A. Our own field and calendar (chosen).** This is decision 278, and it adds no dependency.
- **B. A library such as react-day-picker.** Rejected: it adds a new dependency, and KEPwise has already been through the pitfalls with its own code.
- **C. Keep the native input and only set `lang`.** Rejected: browsers ignore `lang` for this.

## Design

### Pure helpers (`src/lib/format/date-text.ts`)

These come from KEPwise, changed for MM/DD/YYYY and "/":
- `isoToDateText`;
- `dateTextToIso`;
- `maskDateText`.

They are added to the time helpers:
- `hmToTimeText("21:30")` gives "9:30 PM".
- `timeTextToHm(text)` gives "HH:mm", "" or null. It accepts "9:30 PM", "9:30p", "930pm", "9 pm" and 24-hour "21:30". It rejects "13:00 PM" and "9:60".

### `DateField` (`src/components/ui/date-field.tsx`)

It has three parts:
- a text input with the placeholder "MM/DD/YYYY";
- a hidden `type="date"` input;
- a calendar icon.

It handles every pitfall in the notes:
- it emits only a whole date or an explicit clear;
- a `fromText` ref stops the hidden input from rewriting the text;
- a value change from outside updates the text;
- a form reset is handled through `setTimeout(0)`;
- on blur, a half-typed date reverts to the previous text;
- `setCustomValidity` covers an invalid date, a date before min and a date after max;
- after a pick, focus goes to the icon;
- there is no icon when the field is disabled or read-only.

### `DatePicker` (`src/components/ui/date-picker.tsx`)

- It renders through a portal into body.
- On a phone it is a bottom sheet (the existing phone sheet). On desktop it is a popover that flips above the field when there is no room below.
- The week starts on Sunday (US).
- Today has an outline.
- There is a years grid.
- An optional field has "Clear".
- Colours come from tokens.

### `DateTimeField` (`src/components/ui/date-time-field.tsx`)

- A `DateField` sits next to a time text input with the placeholder "h:mm AM". On blur the time is rewritten as "9:30 PM".
- One hidden `type="datetime-local"` input carries `YYYY-MM-DDTHH:mm`.
- The value is emitted only when both the date and the time are whole.
- Clearing the date clears the whole value.

### Tests

- The pure helpers, with every case in the notes.
- A component test for each pitfall.
- Every existing screen test and e2e test must stay green.
- Any test that typed ISO into the native input is checked. A pasted ISO date still works through the mask.

### Time shown as AM/PM everywhere

- `src/lib/format/datetime.ts`:
  - `formatTime` gives "9:30 PM";
  - `formatDayTime`, `formatDateTime` and `formatWindow` give "Fri 11/13 9:30 PM";
  - the "YYYY-MM-DDTHH:mm" helpers for input values stay 24-hour.
- `src/lib/dispatch/kpis.ts` uses `hourCycle: "h23"` only to work out the zone offset, not to show a time, so it stays as it is.
- Unit and e2e tests that expect "21:30"-style text are updated.

## Left to the builder

- The exact popover positioning code.
- The order in which the 21 files are switched over.
