# Card sections per person Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Executed by Sonnet helpers from narrow briefs and verified by the coordinator (decision 492 style).

**Goal:** Each person arranges the side cards of trucks, trailers and drivers. They can hide or show sections, reorder them, and collapse a section by clicking its heading. The arrangement is saved per person and per room (decisions 493, 494).

**Architecture:**

- **Storage.** It reuses `user_table_prefs` (personal, `requireSession`, no audit). Table keys are `card-truck`, `card-trailer` and `card-driver`.
  - The section order and the hidden sections go in `columns` through the existing `saveTablePrefs`, as `{ order, hidden, widths: {} }`.
  - The collapsed sections go in `settings.collapsed`, a new field of `TableSettings` saved through `saveTableSettings`.
- **Rendering.** Each card renders a list of keyed blocks `{ key, title, node }` (the driver card already has `driverSections`). A client component `CardSections` lays the blocks out.
- **No migration.**

**Spec:** decisions 493 (hide, show, reorder and collapse) and 494 (all three cards). The owner's words are on the cards. The Fleet plan's Global Constraints apply: `docs/superpowers/plans/2026-12-07-fleet-tags-and-layout.md`.

**Order:** after Fleet Tasks 4–7. It uses `@dnd-kit` from Fleet Task 4 and touches `src/lib/grid/prefs.ts` after Fleet Task 7 removes `showTrailers`.

## Calls made (coordinator)

1. **A "Customize" button turns on layout mode.** It is a small ghost button at the top of the card's body, shown to everyone with view rights. It is not the card's Edit button, which edits the record. The decision-493 card said "the same Edit button". That would mix up two meanings, so the label is Customize.
2. **Layout mode.**
   - The sections show as a compact list of titles. Each row has a drag handle (`@dnd-kit` sortable with the keyboard sensor) and an eye toggle (Show or Hide).
   - **Done** saves through `saveTablePrefs` and leaves layout mode. **Reset** clears the arrangement, through `saveTablePrefs` with empty lists.
   - A failed save keeps the mode and shows `role="alert"` "Could not save the layout".
3. **Normal mode.**
   - Hidden sections are not rendered at all.
   - A collapsed section renders only a heading row: its title, plus a chevron button with `aria-expanded=false` and the label `Expand <title>`.
   - An expanded section renders the node as today. A small chevron button `Collapse <title>` sits at the top-right of the block. A click on the block's own `h3` toggles too, through event delegation on the wrapper.
   - Each collapse or expand saves optimistically through `saveTableSettings(cardKey, { collapsed })`. On failure it stays as clicked, with no alert, because it is a personal view preference.
4. **The section title is given by the block's `title`, not read from the DOM.** A block whose node renders nothing (no rights, no notes) still appears in layout mode. It is labelled "(empty here)" when its node is null.
5. **Keys are stable English slugs.**
   - Truck: `details`, `compliance`, `files`, `company-files`, `safety`, `drivers`, `maintenance`, `expenses`, `safety-notes`, `notes`, `changes`.
   - Trailer: the same set without `expenses`.
   - Driver: the existing keys of `driverSections`.
   - `UnitDriverSections` renders Drivers and Driver history together, as one block `drivers`, titled "Drivers".
6. **Unknown saved keys are ignored, and new sections are appended.** This is the same rule as `orderColumns`.

## Tasks

### Task A: Pure logic and settings

**Files:**
- Create:
  - `src/lib/cards/sections.ts` and `sections.test.ts`.
- Modify:
  - `src/lib/grid/prefs.ts`: `TableSettings` gains `collapsed: string[]`, default `[]`; `parseTableSettings` keeps at most 50 strings of 1..64 characters, else `[]`.
  - `src/lib/actions/table-prefs.ts`: `saveTableSettings` accepts `collapsed`, validated the same way, else `invalid_input`.
  - Their tests.

**Produces:**
- `CARD_KEYS = { truck: "card-truck", trailer: "card-trailer", driver: "card-driver" } as const`.
- `type CardBlock = { key: string; title: string; node: ReactNode }`. It is a type only.
- `arrangeSections<T extends { key: string }>(blocks: T[], prefs: ColumnPrefs | null): { block: T; hidden: boolean }[]`.
  - The order follows `prefs.order`, then the remaining blocks in their own order. Unknown keys are dropped.
  - `hidden` is true when the key is in `prefs.hidden`.
- `toggleKey(list: string[], key: string): string[]`.

**Tests:**
- arrange with no prefs keeps the order;
- the saved order is applied;
- an unknown key is ignored;
- a new block is appended;
- a hidden block is flagged;
- `parseTableSettings` drops a bad `collapsed`;
- `saveTableSettings` refuses a 51-element or non-string `collapsed` with `invalid_input`.

### Task B: `CardSections` client component

**Files:**
- Create: `src/components/masterdata/card-sections.tsx` and `card-sections.test.tsx`.

**Interface:** `CardSections({ cardKey, blocks, prefs, collapsed }: { cardKey: string; blocks: { key: string; title: string; node: ReactNode }[]; prefs: ColumnPrefs | null; collapsed: string[] })`. Behaviour as in calls 2–4. Colours come only from tokens. UI text is "Customize", "Done", "Reset", "Show <title>", "Hide <title>", "Drag <title>", "Collapse <title>" and "Expand <title>".

**Tests (jsdom, with the actions mocked):**
- a hidden block is not rendered;
- Collapse saves `collapsed` with the key and hides the body;
- Customize → Hide "Maintenance" → Done calls `saveTablePrefs("card-truck", { order, hidden: ["maintenance"], widths: {} })`;
- a keyboard move (Space, ArrowDown, Space) reorders, and Done saves the new order;
- a failed save shows the alert.

### Task C: Wire the three cards

**Files:**
- Modify:
  - `src/components/trucks/truck-detail.tsx`
  - `src/components/trailers/trailer-detail.tsx`
  - `src/components/drivers/driver-detail.tsx`
  - their tests
- Each card:
  - builds its blocks with keys and titles;
  - loads `loadTablePrefs(CARD_KEYS.x)` and `loadTableSettings(CARD_KEYS.x)` in parallel with its other reads;
  - renders `<CardSections …>` in the `DetailPanel` body.
- The subtitle line of the truck card stays above the sections.

**Tests:**
- The existing detail tests still pass.
- One new test per card: with prefs that hide `notes` and put `drivers` first, the rendered order follows.

### Task D: e2e

**File:** `e2e/card-sections.spec.ts` (or the project's e2e folder; follow its naming).

**Steps:**
1. A demo user opens a truck card.
2. Customize, then hide Maintenance, then move Drivers to the top, then Done.
3. Collapse Details.
4. Reload. The order and the collapse hold, and Maintenance is absent.
5. Customize, then Reset. The default order returns.

## Review Focus

1. **A section with no rights or no content.** It must not break the layout list or leave an empty heading.
2. **Saved keys of a section that was removed or renamed later.** They are ignored and never crash the card.
3. **Two tabs of the same user.** The last save wins, and there is no error.
4. **Collapse clicks inside a section's own controls** (Upload, Add paper, Release). They must not toggle. Only the `h3` or the chevron toggles.
5. **Keyboard reordering.** It works and is announced. It is never mouse-only.
