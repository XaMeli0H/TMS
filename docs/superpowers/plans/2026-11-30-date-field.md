# US date field and 12-hour time: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Every date input shows MM/DD/YYYY with our own calendar.
- Every time is typed and shown as 12-hour AM/PM.
- Submitted values stay `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm`.

**Architecture:**
- Pure text helpers live in `src/lib/format/date-text.ts`.
- Three client components live in `src/components/ui/`:
  - `DateField`: a text input, a hidden native input and a calendar icon;
  - `DatePicker`: the calendar, in a portal;
  - `DateTimeField`.
- Then each of the 34 inputs is swapped for one of them.
- The display formatters in `src/lib/format/datetime.ts` switch to 12-hour.

**Tech Stack:** Next 16, React, Tailwind tokens, Vitest with Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-date-field-design.md` (KEPwise pitfalls: `docs/superpowers/specs/2026-11-30-date-field-notes.md`)

## Global Constraints

- No new dependency.
- Colours come only from tokens in `src/app/globals.css`, never palette classes or hex.
- UI text is English and sentence case, with no "!".
- The placeholder is "MM/DD/YYYY", and the time placeholder is "h:mm AM".
- The week starts on Sunday.
- The hidden native input keeps the exact `name`, `form`, `min`, `max`, `required` and `value`/`defaultValue` semantics the old input had. Server actions are not touched.
- CSV formatting (`formatCsvDateTime`) and every "YYYY-MM-DDTHH:mm" value helper stay 24-hour.
- Phone rules (docs/mobile.md): `FIELD_CLASS` applies, which gives 44px height and 16px text. On a phone the calendar opens as a bottom sheet through `Dialog sheet`.
- Never run prettier.
- Do not run `npm run build` while the owner may be running the app. The gate in Task 7 asks first.
- No commits unless the owner asks. Each "Commit" step below means: stage nothing and record the files in the ledger.

## Review Focus

1. The user types half a date ("11/3") into a form that saves on change, such as the grid filters with `onChange={apply}`. The saved value must not be wiped, and no submit may fire.
2. A form reset after a server action error keeps the fields (`useFormAction`). The text must show the hidden input's value again.
3. Validation with min/max: a native `required` must still block submit when the field is empty. The visible input needs the custom validity, because the hidden input is not focusable.
4. The status dialog removes `name` while the user has not typed (`name={typed === null ? undefined : "at_local"}`). `DateTimeField` must pass `name` through unchanged, including `undefined`.
5. Around midnight and noon: 12:00 AM is 00:00, and 12:30 PM is 12:30.

---

### Task 1: Text helpers

**Files:**
- Create: `src/lib/format/date-text.ts`
- Test: `src/lib/format/date-text.test.ts`

**Interfaces:**
- Produces:
  - `isoToDateText(iso?: string | null): string`
  - `dateTextToIso(text: string): string | null`
  - `maskDateText(raw: string): string`
  - `hmToTimeText(hm?: string | null): string`
  - `timeTextToHm(text: string): string | null`

- [ ] **Step 1: Write the failing tests**

```ts
expect(isoToDateText("2026-11-03")).toBe("11/03/2026");
expect(isoToDateText("x")).toBe("");
expect(dateTextToIso("11/03/2026")).toBe("2026-11-03");
expect(dateTextToIso("1/3/2026")).toBe("2026-01-03");
expect(dateTextToIso("2026-11-03")).toBe("2026-11-03");
expect(dateTextToIso("")).toBe("");
expect(dateTextToIso("02/31/2026")).toBeNull();
expect(dateTextToIso("11/03/202")).toBeNull();
expect(maskDateText("11032026")).toBe("11/03/2026");
expect(maskDateText("1103")).toBe("11/03");
expect(maskDateText("2026-11-03")).toBe("11/03/2026");
expect(maskDateText("1/3/2026")).toBe("1/3/2026");
expect(hmToTimeText("00:05")).toBe("12:05 AM");
expect(hmToTimeText("12:30")).toBe("12:30 PM");
expect(hmToTimeText("21:30")).toBe("9:30 PM");
expect(hmToTimeText("")).toBe("");
for (const [t, hm] of [["9:30 PM", "21:30"], ["9:30p", "21:30"], ["930pm", "21:30"], ["9 pm", "21:00"], ["12 am", "00:00"], ["21:30", "21:30"], ["7:05", "07:05"], ["", ""]]) {
  expect(timeTextToHm(t)).toBe(hm);
}
for (const bad of ["13:00 PM", "9:60", "25:00", "0 pm", "9:3"]) expect(timeTextToHm(bad)).toBeNull();
```

- [ ] **Step 2: Run the tests and see them fail.** Run `npx vitest run src/lib/format/date-text.test.ts`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement.**
  - Port the KEPwise helpers from the notes, with the group order M/D/Y and the separator "/".
  - Time with no AM/PM is read as 24-hour.
  - "9:3" is null, because the minutes are half-typed.
- [ ] **Step 4: Run the tests and see them pass.** Expected: PASS.
- [ ] **Step 5: Ledger** the files.

### Task 2: 12-hour display

**Files:**
- Modify: `src/lib/format/datetime.ts`. That means `parts()` and `formatTime`, which in turn drive `formatDayTime`, `formatDateTime` and `formatWindow`. Read the whole set of exported formatters first.
- Modify: `src/lib/format/datetime.test.ts` and every unit test that asserts time text. Find them with `grep -rlE "\b[0-2][0-9]:[0-5][0-9]\b" src --include='*.test.tsx'`.
- Modify: any `e2e/*.spec.ts` that asserts shown time text. Do not change values typed into inputs.

**Interfaces:**
- Produces:
  - `formatTime(iso, tz)` returns "9:30 PM" or "7:00 AM", and "9:30 PM CST" with `{ zone: true }`;
  - `formatDayTime` returns "Fri 11/13 9:30 PM".

- [ ] **Step 1:** Change the expectations in `datetime.test.ts`:
  - "07:00" becomes "7:00 AM";
  - "Fri 11/13 21:30" becomes "Fri 11/13 9:30 PM";
  - midnight is "12:00 AM", and noon is "12:00 PM".

  Run them. Expected: FAIL.
- [ ] **Step 2:** Build the time from `hourCycle: "h23"` parts with `hmToTimeText` from Task 1, so the hour is not padded. Leave `formatCsvDateTime` and the local-value helpers alone. Run them. Expected: PASS.
- [ ] **Step 3:** Run `npm run test 2>&1 | tail -n 40` and update every failing time-text expectation, but only time-of-day text. Expected: all green.
- [ ] **Step 4:** Grep `e2e` for shown-time assertions and update them. They run in Task 7.

### Task 3: DatePicker and DateField

**Files:**
- Create: `src/components/ui/date-picker.tsx`
- Create: `src/components/ui/date-field.tsx`
- Create: `src/components/ui/date-field.test.tsx`
- Modify: `src/components/ui/icon.tsx`, to add a `"calendar"` icon in the same SVG style.

**Interfaces:**
- Consumes: Task 1 helpers; `FIELD_CLASS` from `input.tsx`; `useIsPhone` and `Dialog` (with `sheet`).
- Produces:
  - `DateField(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { onValue?: (iso: string) => void })`.
  - `onChange` is forwarded from the hidden input as a real change event, so `e.currentTarget.form` works for the grid filters.
  - `id` goes to the visible input, so `<Field name>` labels and `getByLabel` find it. It defaults to `name`, as `Input` does. The hidden input gets `${id}-value` and no label.
  - `DatePicker({ value, min, max, optional, onPick, onClear, onClose, anchor })`.

- [ ] **Step 1: Write the failing tests**, one per pitfall:
  - typing "11032026" shows "11/03/2026", and the hidden input reads "2026-11-03";
  - pasting "2026-11-03" works the same way;
  - with a defaultValue, typing "11/0" keeps the hidden input at the old value, and `onChange` is not called;
  - a rerender with a new `value` updates the text;
  - `form.reset()` brings the text back after a tick (use `vi.useFakeTimers` or `await waitFor`);
  - blur with half text restores the previous text;
  - "02/31/2026" makes `validationMessage` non-empty on the visible input, and so does a date below `min`;
  - an icon click opens a dialog/popover with a grid where Sunday is the first column header;
  - a day click sets the value, closes the calendar and focuses the icon;
  - `readOnly` and `disabled` render no icon;
  - an optional field shows "Clear", and clicking it emits "";
  - `required` with empty text blocks `form.checkValidity()`.
- [ ] **Step 2:** Run `npx vitest run src/components/ui/date-field.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**, following the notes' "Pitfalls" list item by item.
  - The popover is `position: fixed` in a portal. It flips above when there is no room below and is clamped to the viewport. It recomputes on `resize` and on capture `scroll`.
  - On a phone it is `Dialog` with `sheet`.
  - The years grid is a view toggle on the month title.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npx vitest run src/components/ui`, which must stay green.

### Task 4: TimeField and DateTimeField

**Files:**
- Create: `src/components/ui/date-time-field.tsx`
- Create: `src/components/ui/date-time-field.test.tsx`

**Interfaces:**
- Consumes: `DateField` and `timeTextToHm`/`hmToTimeText`.
- Produces: `DateTimeField(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">)`.
  - It accepts the same `value`/`defaultValue`/`onChange`/`min`/`max`/`name` (which may be undefined) as `<input type="datetime-local">`.
  - The hidden input is `type="datetime-local"`.

- [ ] **Step 1: Write the failing tests:**
  - with the value "2026-11-13T21:30", it shows "11/13/2026" and "9:30 PM";
  - typing "6:05a" and blurring gives the hidden value "2026-11-13T06:05", and the text "6:05 AM";
  - half time ("6:0") does not change the value;
  - clearing the date emits "";
  - `name={undefined}` renders a hidden input with no name;
  - `max` makes a later value invalid.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The date part reuses `DateField` without a name, and the combined value lives in one hidden input.
- [ ] **Step 4:** Run. Expected: PASS.

### Task 5: Swap the 29 date inputs

**Files:** every `type="date"` from `grep -rn 'type="date"' src`. There are 29 lines in 17 files.

- [ ] **Step 1:** In each file, replace `<Input type="date" …>` and `<input type="date" …>` with `<DateField …>`, keeping every prop. The extra classes on the raw inputs (`w-auto py-1`, `PHONE_DATE`, `SMALL_FIELD`) go through `className` onto the wrapper.
- [ ] **Step 2:** Run `grep -rn 'type="date"' src | grep -v "src/components/ui/date-"`. Expected: no output.
- [ ] **Step 3:** Run `npm run typecheck && npm run lint && npm run test 2>&1 | tail -n 40`. Expected: green.
  - Update tests that used `getByDisplayValue("2026-…")` or fired change on the old input, so they type text or read the hidden input instead.
  - Keep the scanner `src/lib/qa/form-action-hook.test.ts` green.

### Task 6: Swap the 5 date-time inputs

**Files:**
- `stops-editor.tsx:248,251`
- `too-fast-dialog.tsx:68`
- `status-dialog.tsx:124-135`
- `accident-form.tsx:69`

- [ ] **Step 1:** Replace each one with `<DateTimeField …>`, keeping its props. The status dialog's `onBlur`, which resets an empty typed value, must still fire, so forward `onBlur` from the wrapper.
- [ ] **Step 2:** Run `grep -rn 'type="datetime-local"' src | grep -v "src/components/ui/"`. Expected: no output.
- [ ] **Step 3:** Run `npm run test 2>&1 | tail -n 40`. Expected: green. `too-fast-dialog.test.tsx` and the status/stops tests are updated to type the US text.

### Task 7: e2e, release note, gate

**Files:**
- `e2e/**/*.spec.ts` that `fill()` a date or date-time. Search for `fill(` near the date labels: reports.spec.ts:140-141, expenses.spec.ts:90, phone/money.spec.ts:408-409, plus any `datetime`.
- `src/lib/releases/notes.ts`

- [ ] **Step 1:** Make the e2e fills type US text, such as "11/03/2026" or "9:30 PM". `fill()` on the visible input with ISO also works through the mask, but US text is preferred because it is what a person types.
- [ ] **Step 2:** Add the release "2026-11-30.7", "Dates and times". It has two items, with no "!", in sentence case, each at most 140 characters:
  - "Dates are typed as MM/DD/YYYY, with a calendar button";
  - "Times show and are typed as 12-hour AM/PM".

  Then run `npx vitest run src/lib/releases`.
- [ ] **Step 3:** Ask the owner on a card before `npm run qa`, because it builds and resets the local DB. Then run `npm run qa > $TMPDIR/qa.log 2>&1; tail -n 40 $TMPDIR/qa.log`. Expected: it ends green.
- [ ] **Step 4:** Show the owner a load form and the planner in the Outpost preview.
