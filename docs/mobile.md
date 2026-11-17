# The phone version

TMS is one responsive app. This guide is for whoever adapts the next screens: what is shared, how to use it,
and what each screen must pass before it counts as done on a phone.

## The breakpoint

- **Phone** = narrower than **768px** (Tailwind `md`). Write phone styles with the `max-md:` variant only.
- From 768px up the desktop layout stays exactly as it was. A desktop class is never edited for the phone:
  add `max-md:…` beside it. An element that exists only on a phone is `md:hidden`; one only on a desktop is
  `max-md:hidden` (both are `display: none` on the other side, so they take no space).
- No user-agent sniffing for layout. Layout is CSS; JavaScript decides only behaviour that truly differs
  (the Back arrow's history step, the keyboard height, the install offer), and the server HTML is the same
  for every width, so nothing jumps after hydration.
- Proof for every change: screenshots at 1440×900 and 1280×800 before and after, compared pixel by pixel
  (live times aside), plus the phone sizes below.

Sizes to look at: iPhone 15 Pro (393×852 device, 393×659 page in Playwright), Pixel 7 (412×915), 360×740 (the
smallest target), and 768×1024 (the first desktop width — it must look exactly as before).

## The shell

`src/components/shell/app-shell.tsx`

- The sidebar is hidden; the shell is one column: the page (`<main>`, the only thing that scrolls) and the
  **tab bar** under it, in the layout flow (not `position: fixed`, which jitters on iOS).
- The tab bar (`tab-bar.tsx`) shows up to four destinations, the first the person may open in this order:
  **Loads, Live map, Planner, Accounting, Drivers, Trucks** (`PHONE_TAB_ORDER` in `src/lib/shell/nav.ts`,
  `phoneTabs()`), then **Menu**. Rights come from `navFor()`, the sidebar's own rule, so a tab never offers
  a page the sidebar would not. Labels are always shown. The current tab has `aria-current="page"`; on a
  page that lives in the menu (Customers, Settings…) the Menu tab is marked but not "current".
- **Menu** is a page, `/menu` (`phone-menu.tsx`): every sidebar item in its groups, the person and the
  room switcher, the theme, Install app, Sign out. It is a URL, so Back works and it needs no state.
- Do not add a destination to the tab bar for one screen. Change `PHONE_TAB_ORDER` only for everyone.

### Top bar

`TopBar` needs no changes from a page: on a phone the title truncates, KPIs move to a strip under it, the
action and the zone control stay at the right, and it keeps clear of the notch.

- A list's create action: use `NewRecordLink` (`top-bar.tsx`): "New load" on a desktop, "+ New" on a phone,
  named "New load" for screen readers and tests. Another wide action: hide its long label with
  `max-md:hidden`, show a short one with `md:hidden`, keep the full name in `aria-label` (see `SettingsAction`).
- Two actions plus the zone control is the most a 360px bar holds.
- A section switch that does not fit beside the title (Safety's Expirations / Accidents): pass it to
  `TopBar`'s `phoneRow` (`MasterListPage` forwards `phoneRow` too): a full-width row under the bar on a
  phone, nothing from 768px up; hide the bar's own copy with `max-md:hidden` (`safety-sections.tsx`).
- An action that lives in the list's own bar on a desktop (Maintenance's Report a problem) can move to
  the top bar on a phone: `<span className="md:hidden"><NewRecordLink … short="Report" /></span>` and
  `max-md:hidden` on the bar's copy.

## Records, dialogs and sheets

### The record view (`?id=`)

`DetailPanel` becomes a full-screen view over the page on a phone: a sticky header with a **Back** arrow in
place of the ×, the content scrolling, the footer's actions sticky at the bottom. The page's top bar and list
step aside (`data-topbar`, `data-grid-root`; the list keeps its scroll). Back goes back in history when the
record was opened inside the app, and to `closeHref` when the URL was opened directly (a shared link).
Nothing to do per screen: render the panel as before.

### Dialogs

`Dialog` (`src/components/ui/dialog.tsx`) opens as a sheet on a phone:

- `width="lg"` (forms) → a **full-height sheet**; `width="md"` → a **bottom sheet** as tall as its content.
  Override with `sheet="full" | "auto"`.
- The form's footer row must use `DIALOG_FOOTER` (or add `DIALOG_FOOTER_PHONE` to a footer whose desktop
  classes differ): on a phone it sticks to the bottom of the sheet, buttons share the width, and it stays
  above the keyboard. A dialog without it scrolls its buttons away with the form.
- The sheet's size follows the visible viewport above the on-screen keyboard (`--vvh`, `--vvt`, `--kb`, set
  by `PwaRuntime`); iOS does not shrink the layout for the keyboard, so never size a sheet with `vh`.
- Focus handling, Esc, the backdrop, "Discard your changes?" and the Back guard are the same as on a desktop.

## Lists

`DataGrid` draws the same table as **card rows** on a phone (CSS in `globals.css`, `table[data-cards]`): no
second copy of the rows, no layout flash. Each column has a phone role:

| `phone` | where |
| --- | --- |
| `"primary"` | the first line: the record's name, its status pill; `align: "right"` puts it at the line's end (a total) |
| `"secondary"` | the second line, values separated by "·" |
| `"tertiary"` | a third, quieter line |
| `"hidden"` | not on the card (the record view shows everything) |

Defaults (`phoneRoles` in `src/lib/grid/phone.ts`), so an untouched list already reads well: the first column
and a column keyed `status` are primary; when no column of the list chooses secondary or tertiary, the next
two columns are secondary; the rest are hidden. A column the person hid in Columns stays off the card too.

`phoneCell(row)` gives the card a shorter content for a column (route "Green Bay, WI → Kansas City, MO",
"Truck 1036"). Return `null` and the column leaves this row's card (an expiry that is fine: `expiryAlert`).
A two-line cell without a `phoneCell` shows its first line on the card.

How to give a list its card: pick one line that names the record and its state, one line that tells records
apart at a glance, and at most one line of what needs attention. Examples: `load-columns.tsx`,
`truck-columns.tsx`, `driver-columns.tsx`, `place-columns.tsx`.

Around the table:

- Search stays on screen; the filters, the sort (the sortable columns shown), Columns and Export move into the
  **Filters** bottom sheet (`grid-filters-sheet.tsx`). Its button shows how many filters are in use.
- The footer is "1–25 of 273" with Previous / Next; the caller's totals take their own line and wrap.
- Tabs scroll sideways and bring the current one into view.
- A tap anywhere on a card opens the record (the row's link is still the first cell's).

A list that is not a `DataGrid` (its own `<table>`) gets none of this by itself. Either move it to `DataGrid`
or give the same table the same card rows (Accounting, Expenses and Payroll do: `accounting-screen.tsx`,
`expenses-screen.tsx`, `payroll-screen.tsx`):

- `data-cards` on the `<table>`, `data-phone` on every `<td>`; after the first cell the two break cells
  `<td data-phone-break aria-hidden className="hidden" />` and `<td data-phone-break="3" … />` (not displayed
  from 768px up; `aria-hidden`, so `getByRole("cell")` counts stay as they were).
- Two roles only these tables use: `"line"`, a full-width line that wraps (an invoice's three papers), and
  `"actions"`, the row's buttons on their own full-width line (a form opened there takes the width).
- A cell can exist for the phone only (`className="hidden"`: the card CSS shows it below 768px), for a value the
  desktop keeps elsewhere (the QuickBooks mark). A bare value gets its word on the card only:
  `<span className="md:hidden">Due </span>`.
- A value and its unit that must stay together in a secondary cell go in one `<span>` (the cell is a flex row with
  a gap: "211 gal", not "211  gal").
- An empty value leaves the card with `data-phone={value ? "secondary" : "hidden"}` (a "—" would show).
- A tap on the whole card: give the record's link `max-md:after:absolute max-md:after:inset-0 max-md:after:content-['']`
  and the `<tr>` `max-md:relative` (Payroll).
- A flexible primary cell that must give way (a driver's name between the number and the amount):
  `max-md:flex-[1_1_0%]!` (the card CSS is un-layered, so only an important utility beats its `flex`).
- A screen with bars above its list (search, totals, filters) scrolls as one on a phone instead of giving the list
  a sliver: the screen's root `max-md:overflow-y-auto max-md:[&>*]:shrink-0` (without `shrink-0` the tab row
  collapses to nothing), the list's box `max-md:flex-none max-md:overflow-visible`, the pager
  `max-md:sticky max-md:bottom-0 max-md:bg-bg`.

A table that is a matrix of figures (Reports' breakdown) can be cards with a label–value grid instead, all in
Tailwind classes on the table (`reports-screen.tsx`): the label is the cell's `data-label` shown by
`max-md:before:content-[attr(data-label)]`, the Total row is the first card (`tfoot` `max-md:order-first`), and the
sort moves into a "Sort by" sheet (`sort-sheet.tsx`).

### Filters of a list that is not a DataGrid

`FiltersSheet` (`src/components/ui/filters-sheet.tsx`): the phone's "Filters" button (with the count in use) and a
bottom sheet holding the caller's GET form; hide the desktop filter bar's form with `max-md:hidden` and render the
same fields stacked in the sheet, its footer `DIALOG_FOOTER_PHONE` with Clear filters and Show results (Expenses).

### A small form opened in place

`SheetOnPhone` (`src/components/ui/phone-sheet.tsx`): wrap a form that a button opens in place (Mark paid under an
invoice, Add amount on a settlement). On a desktop it renders the children where they are, exactly as before; on a
phone they open in a `Dialog` sheet titled `title`. Give the form's button row `DIALOG_FOOTER_PHONE`. It decides at
the tap (`useIsPhone()`, false on the server and at hydration), so nothing on the page moves; use `useIsPhone` only
for behaviour that starts after a tap.

### Actions that stick in a record view

The settlement card (`settlement-card.tsx`) puts its controls in a wrapper that is sticky at the bottom of the
record view on a phone and hides the footer after it (`max-md:[&~*]:hidden`); the footer's link (Print sheet) comes
along inside the bar with `md:hidden`. Desktop: the wrapper is a plain block, the footer as before.

## Charts

Charts stay hand-written SVG. A `viewBox` scaled from 640px to a 330px card shrinks 11px text to 5px, so each chart
is drawn twice from the same data: the desktop drawing (unchanged, `max-md:hidden`) and a phone drawing about 340
wide (`md:hidden`), where the text stays about its size. The phone drawing writes short axis values
(`formatAxisCompact`: "$25K"), thins the x labels so none overlaps (`labelStep`), keeps bars at least about 4px
(52 weeks fit; no sideways scrolling inside the card) and draws a bar's value only when it fits its slot
(`valueLabelFits`); `data-drawing="desktop" | "phone"` names each. One table under the chart carries every number.
(`stats-chart.tsx`, `trend-chart.tsx`, helpers in `src/lib/reports/stats-charts.ts`.)

An `sr-only` `<table>` still widens `<main>` on a phone (a table ignores `overflow: hidden`): put `sr-only` on a
`<div>` around it.

## Print pages

The printable invoice and the settlement sheets read on a phone's screen and print as before. Their phone classes
are `max-md:not-print:…`: a printed US Letter page is 7.5in (720px) wide, under 768px, so a plain `max-md:` class
would change the paper too.

### Hand-built tables

- A record list with its own `<table>` can borrow the grid's card CSS: `data-cards` on the table,
  `data-row` on each `<tr>`, `data-phone="primary|secondary|tertiary|hidden"` on each `<td>`, and the two
  break cells after the first one (`<td data-phone-break="" aria-hidden="true" className="hidden" />`,
  then `data-phone-break="3"`). Tap anywhere on the card: the first cell's link covers the row
  (`max-md:relative` on the `<tr>`, `max-md:after:absolute max-md:after:inset-0 max-md:after:content-['']`
  on the link). Example: `maintenance-screen.tsx`; its filters go into a sheet of their own
  (`maintenance-filters-sheet.tsx`, the same look as the grid's).
- Other tables (a preview, a result, a history, a match list) get cards by classes only: the table, the
  `<tbody>` and the cells `max-md:block`, the `<thead>` and `<colgroup>` `max-md:hidden`, each `<tr>`
  `max-md:flex max-md:flex-wrap` with a bottom line, cells reset with `max-md:border-0 max-md:p-0`, a
  cell on a line of its own `max-md:basis-full`, the order changed with `max-md:order-*`. A word the
  desktop's header gave ("Row", "VIN") goes in front of the value as `<span className="md:hidden">` or,
  where tests read the cell's text, as `max-md:before:content-['VIN_']`. Examples: `import-wizard.tsx`,
  `import-history.tsx`, `match-table.tsx`, `fleet-import.tsx`.
- A form inside a card row (Set vehicle id) takes the card's full width (`max-md:basis-full`).
- A matrix of radios (the rights matrix) stays one `<table>`: each module a row, its three radios
  wrapped in `<label className="contents max-md:relative max-md:flex max-md:min-h-11 …">` with the
  choice's word in a `md:hidden` span, the radio `max-md:sr-only`, the chosen part styled with
  `max-md:has-checked:…`. The label needs `max-md:relative`: an `sr-only` radio is positioned absolutely,
  and focusing it would otherwise scroll the sheet to wherever its containing block is.
- A note that answers a control (the full-access warning) shows next to that control on a phone, not
  at the foot of a long list.
- A confirmation that opens in the row on a desktop (Import › History's Undo) opens as a bottom sheet
  on a phone: the choice is made at the tap with `matchMedia("(width < 48rem)")`, so nothing moves on load.
- A sticky bar of a page's own form (Import's Apply / Cancel): `max-md:sticky max-md:bottom-0` with the
  page's background and a top line, the negative margins of the scroll box's padding.

## Forms and inputs

- `Input`, `Select`, `Textarea`, `Combobox`: 44px tall and 16px text on a phone (iOS zooms into anything
  smaller; zoom itself stays allowed: never set `maximum-scale` or `user-scalable`).
- `Input` adds the keyboard and autofill hints the field's kind implies, unless the caller set them:
  `type="email"` → email keyboard, no capitals; `type="tel"` → phone pad; `inputMode="decimal" | "numeric"`
  → no autofill, a "done" key. Say the kind: money and miles `inputMode="decimal"`, whole numbers
  `"numeric"`, phone `type="tel"`, email `type="email"`. ZIP is `"numeric"` (no letters in a US ZIP; note
  that the iOS number pad has no hyphen, so ZIP+4 needs the text keyboard).
- Dates and times stay native inputs (`type="date"`, `datetime-local`): the phone's own picker.
- Buttons are 44px tall on a phone; an icon-only control is at least 44×44 (`max-md:size-11`).
- Entity forms are one column on a phone (`EntityForm`); rows of fields side by side (`flex`, `grid-cols-3`)
  need `max-md:flex-wrap` / `max-md:grid-cols-1` like the load form's stops and charges.
- The combobox list opens under (or over) the field within the part of the screen the keyboard leaves.
- A file picker (Import) is a large dashed box on a phone with the browser's own button filled
  (`max-md:file:*` classes): people pick from Files or Drive, so the control must be obvious.
- `Segmented` (the theme choice) has 44px parts on a phone.

### Files and the camera

`PhoneFilePicker` (`src/components/ui/phone-file-picker.tsx`) gives a form's file input two phone buttons:
**Take photo** (`accept="image/*" capture="environment"`: the camera opens directly) and **Choose file**
(the phone's own picker: library, files), and lists what is chosen with Remove. It writes into the form's own
`<input type="file">` (pass it as `target`), so the form's code and its desktop input stay as they are; hide
that input on a phone with `max-md:hidden` and keep its label (the picker sits under it). `multiple` gathers
every photo taken; `large` is the driver page's size. Used by the load card's upload and the driver upload
page (`/u/<token>`); the receipt photo of Expenses can use it the same way.

## Maps and sheets of a screen's own

The live map (`live-sheet.tsx`) is the pattern for a screen whose list sits over a map: the list is a bottom
sheet with three heights (peek: the handle and the heading; half; full, leaving the map's top controls in
reach), dragged by its handle only (a button: a tap moves to the next height), so the map keeps every touch
gesture. Heights are CSS variables on the frame (`--sheet-h`, `--peek`); a drag sets them inline and the
release settles on the nearest height (`sheet-snap.ts`), with the transition off under reduced motion. The
map's own area ends at the peek line, so a map's legal marks and controls at its bottom stay visible.

## The installed app

- `src/app/manifest.ts`: name and short name "TMS", `id` and `start_url` "/" (the app sends each person to
  their own home page), standalone, the light page colour from the tokens (`src/lib/pwa/tokens.ts`).
- Icons: drawn once in `public/icons/icon.svg`; `node scripts/render-icons.mjs` renders every PNG (192, 512,
  maskable 192/512 with the mark inside the safe zone, apple-touch-icon 180, favicon 32) with the project's
  Playwright. After changing the SVG, re-render and bump `?v=` in the manifest and the root layout.
- `viewport-fit=cover`; the shell pads itself with the safe-area insets (`pt-safe`, `pb-safe`, `pl-safe`,
  `pr-safe` utilities in `globals.css`; zero on a desktop).
- `theme-color` follows the theme being shown: the root layout's script sets it before the first paint from
  the page's own `--bg`, `PwaRuntime` keeps it in step with the theme button and the system setting.
- No rubber-band scrolling of the page; scroll containers use `overscroll-contain`.
- **No service worker** in this phase: the app is authenticated and multi-tenant, and a worker would only
  bring an offline page. If one is added later, it may precache only `/offline` and the icons and handle
  navigations network-first with that fallback; never cache app HTML, API answers or `/_next` data.
- Install app (Menu): the browser's own offer where there is one (Chrome, Edge, Samsung Internet), else one
  sentence for the platform; hidden in the installed app.

## Do and don't

- Do use tokens for every colour; a new surface gets a new token in `globals.css`.
- Do keep phone and desktop as one component; switch with classes, not with a second copy of the screen.
- Do keep every action reachable on a phone: if a control is hidden, it moves somewhere (a sheet, the record
  view, the menu).
- Don't use `position: fixed` for bars inside the page; sheets are `<dialog>`s in the top layer.
- Don't size anything with `vh` on a phone (use the sheets, `dvh`, or the `--vvh` variables).
- Don't add hover-only affordances; a tap must do what a hover shows.
- Don't truncate the identifying value of a record (its number, its name); truncate the details.

## Tablet (768–1023px)

The desktop layout from 768px, with a few rules in `globals.css` that apply only between 768 and 1023px
(`@media (48rem <= width < 64rem)`); 1024px and up is untouched:

- The record panel (`aside[data-detail-view]`) lies over the right of the list instead of squeezing it,
  so the list, its filter bar and its columns keep their width.
- The live map keeps its card beside the map (its layer bar is on the map); the list column gives way
  (`minmax(0, 300px)`), and at the narrow end the map yields while a card is open.
- A table with a pinned (sticky) actions column keeps a minimum width of 820px and scrolls inside its
  own box, so no column is hidden under the pinned one (Accounting).
- The top bar wraps (the live map's five KPIs no longer push the zone control off the edge).

## Checklist for each screen

1. 393, 412 and 360 wide: no sideways scrolling, measured — `main.scrollWidth <= main.clientWidth` and the
   document no wider than the screen (e2e/phone/shell.spec.ts does this for the main pages).
2. Every tap target is at least 44×44px.
3. Every form's primary and secondary buttons are visible with the keyboard open (sticky `DIALOG_FOOTER`).
4. Light and dark themes both checked, on screenshots.
5. No text cut to nonsense: names and numbers whole, details may end in "…".
6. The record view opens full screen and Back returns to the same place in the list.
7. 1440×900 and 1280×800 unchanged, before and after.
8. A real phone pass for what emulation cannot show: the keyboard over a sheet, the installed app's status
   bar and safe areas, the native date picker.

## Testing

- `npx playwright test --project phone` runs `e2e/phone/` on an iPhone 15 Pro; `--project desktop` runs the
  rest as before; plain `npx playwright test` runs both.
- `e2e/phone/money.spec.ts`: Accounting, Expenses, Payroll and Reports on a phone (phase 2).
- Unit tests next to the code: `src/lib/shell/phone-tabs.test.ts`, `src/lib/grid/phone.test.ts`,
  `src/components/ui/phone-sheet.test.tsx`, `src/components/ui/filters-sheet.test.tsx`,
  `src/components/grid/grid-filters-sheet.test.tsx`, `src/components/shell/tab-bar.test.tsx`,
  `src/app/manifest.test.ts`.
- `e2e/phone/misc.spec.ts`: Safety, Maintenance, Import, Settings (team rights), Teams, Platform › Rooms and
  every page of the menu for four roles; unit tests `rights-matrix.test.tsx`,
  `maintenance-filters-sheet.test.tsx`, the phone case in `undo-button.test.tsx` and `expiration-columns.test.tsx`.

## Adapted in phase 2

- **Live map** (`/live`): the map fills the screen, the list is the bottom sheet above. The KPIs stay the top
  bar's scrolling strip. Choosing a load in the list shows it on the map first (`?view=map`: route, trip
  strip with Open load and ×), the map centring on its truck; Open load is the full-screen card, whose Back
  returns to the map. Choosing a truck drops the sheet to peek and centres the map (as on a desktop). The layer
  bar and the Apple map's Map / Satellite are touch-sized segments on one line.
- **Planner** (`/planner`): a phone opens on one day (`?day=`), the week's days as chips: each driver with that
  day's loads (number, route, times) or Free. `?view=week` is the full matrix, scrolling sideways inside its
  box with a sticky, narrower driver column; `?view=unassigned` the loads without a driver. Assign on an
  unassigned load lists the day's drivers (the load's pickup day) with Assign here or the board's own refusal.
- **Loads, the rest**: Update status (step buttons span the sheet, Close sticks at its bottom; the too-fast
  question is a sheet with its own footer), Assign crew and Cancel load (already sheets), touch-sized crew and
  billing links, the card's upload with Take photo / Choose file, the queue's card rows, and the driver upload
  page (`/u/<token>`: big kind buttons, Take photo / Choose files with the list of what will be sent, safe
  areas).

## Remaining screens

Not adapted yet (phase 2 adapted Safety, Maintenance, Import, Settings, Platform › Rooms, Drivers › Teams and
the 768–1023px range; see the sections above). Each works on a phone at least as before (the shell, the sheets and the inputs apply
to them), but needs its own pass. Effort is a rough guess for one person.

| Screen | What it needs | Effort |
| --- | --- | --- |
| Accounting (`/accounting`, invoices, payments) | Its own tables (not `DataGrid`) are clipped on a phone: move to `DataGrid` or give them card rows; invoice actions into the record view; totals line wraps. | 2 days |
| Expenses | Same as Accounting; the receipt photo upload wants camera and gallery buttons. | 1–2 days |
| Payroll (settlements, pay items, pay terms) | Settlement tables to cards; the settlement detail as a record view; pay-terms form already one column. | 2 days |
| Reports / Stats | Charts need a narrow layout (one chart per row, legends under the chart, tables scroll inside their own box). | 2 days |
| Live map (`/live`) | Map full screen with a bottom sheet for the selected truck/load instead of the side list; layer bar as chips; KPIs strip already wraps. | 2–3 days |
| Planner (`/planner`) | The week board does not fit a phone: a day view (one truck per row, swipe days) or a read-only agenda list; drag and drop replaced by "Move to…" actions. | 3–4 days |
| Import wizard | Upload works; the mapping step's wide table needs a one-field-per-row layout. | 1–2 days |
| Safety (accidents, papers) | Accidents is a `MasterListPage` (gets the cards with defaults): choose its phone roles; papers list and close-accident dialog to check. | 1 day |
| Maintenance | Hand-built toolbar and table: move to `DataGrid` filters or add the Filters sheet; repair actions. | 1–2 days |
| Settings → Company, Accounting, Telematics | Forms are mostly one column already; Telematics' token and vehicle mapping table need a check. | 0.5–1 day |
| Unconfirmed uploads (`/loads/documents`) | Done in phase 2 (card rows). Left: View opens the file in a new tab, which in the installed app needs a way back (a real phone check). | 0.5 day |
| Platform → Rooms | `RoomForm` sheets work; the rooms table and room card to check. | 0.5 day |
| Drivers → Teams | `MasterListPage`: choose phone roles. | 0.5 day |
| 768–1023px (tablet) | The desktop layout there is cramped (the loads filter bar runs under an open record panel at 768). Changing it breaks "desktop unchanged", so it needs its own decision. | 1 day |
| Unconfirmed uploads (`/loads/documents`) | Queue table to cards; the document preview opens a file viewer that needs a way back in the installed app. | 1 day |
| Print pages | Not for phones (US Letter); leave. | — |
