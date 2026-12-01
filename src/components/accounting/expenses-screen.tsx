import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { FiltersSheet } from "@/components/ui/filters-sheet";
import { FIELD_CLASS } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { ACCOUNTING_TABS, DEFAULT_ACCOUNTING_TAB, type AccountingTab } from "@/lib/accounting/model";
import { accountingHref, type AccountingState } from "@/lib/accounting/screen";
import { gallonsToThousandths, formatGallons, formatPerGallon, pricePerGallonCents, totalsLine, type ExpenseTotals } from "@/lib/expenses/calc";
import { EXPENSE_KINDS, EXPENSES_PATH, expenseKindLabel, FUEL_IMPORT_PATH } from "@/lib/expenses/model";
import { expenseDialogHref, expensesExportHref, expensesHref, type ExpensesState } from "@/lib/expenses/screen";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { ExpenseOption, UnitExpenseListRow } from "@/types/database";
import { ArchiveExpenseButton } from "./archive-expense-button";
import { DateField } from "@/components/ui/date-field";

const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text max-md:min-h-11";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50 max-md:min-h-11";
const TH = "border-b border-line px-2 py-2 font-normal first:pl-[18px] last:pr-[18px]";
const TD = "border-b border-line px-2 py-2 align-top first:pl-[18px] last:pr-[18px]";

const HEADS: { label: string; right?: boolean }[] = [
  { label: "Date" },
  { label: "Truck" },
  { label: "Driver" },
  { label: "Kind" },
  { label: "Vendor" },
  { label: "State" },
  { label: "Gallons", right: true },
  { label: "$/gal", right: true },
  { label: "Amount", right: true },
  { label: "Load" },
];

/** A word that names a bare value on the phone's card ("Truck 1036", "Load 2611-00012"). */
const PhoneWord = ({ children }: { children: string }) => <span className="text-muted md:hidden">{children} </span>;

const INVOICE_HOME: AccountingState = { tab: DEFAULT_ACCOUNTING_TAB, q: "", page: 1 };
const filtering = (s: ExpensesState) => s.kind !== null || s.truck !== null || s.from !== null || s.to !== null;
/** How many of the filters are in use (the phone's Filters button); a period counts once. */
export const expenseFilterCount = (s: ExpensesState) => [s.kind, s.truck, s.from ?? s.to].filter((v) => v !== null).length;

/** The filter fields (kind, truck, period): the desktop bar's inline, the phone sheet's stacked (`stacked`). */
function FilterFields({ state, trucks, stacked }: { state: ExpensesState; trucks: ExpenseOption[]; stacked?: boolean }) {
  const label = stacked ? "flex flex-col gap-1.5 text-text2" : "flex items-center gap-1.5 text-text2";
  const field = cx(FIELD_CLASS, stacked ? "w-full" : "w-auto py-1");
  return (
    <>
      <label className={label}>
        Kind
        <select name="kind" defaultValue={state.kind ?? ""} className={field}>
          <option value="">All kinds</option>
          {EXPENSE_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Truck
        <select name="truck" defaultValue={state.truck ?? ""} className={field}>
          <option value="">All trucks</option>
          {trucks
            .filter((t) => !t.archived || t.id === state.truck)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
        </select>
      </label>
      <div className={stacked ? "grid grid-cols-2 gap-2" : "contents"}>
        <label className={cx(label, stacked && "min-w-0")}>
          From
          <DateField name="from" defaultValue={state.from ?? ""} className={stacked ? undefined : "py-1"} wrapperClassName={stacked ? undefined : "w-40"} />
        </label>
        <label className={cx(label, stacked && "min-w-0")}>
          To
          <DateField name="to" defaultValue={state.to ?? ""} className={stacked ? undefined : "py-1"} wrapperClassName={stacked ? undefined : "w-40"} />
        </label>
      </div>
    </>
  );
}

/**
 * The Expenses tab of Accounting (Phase 11): the truck expenses of the room,
 * the newest day first, filtered by kind, truck and period; the totals line
 * over every filtered row; the CSV export; Add expense, Edit and Archive for
 * accounting editors (`can.edit`). A load's number opens its card for people
 * with loads view (`can.loads`).
 */
export function ExpensesScreen(p: {
  state: ExpensesState;
  counts: Record<AccountingTab, number>;
  rows: UnitExpenseListRow[];
  total: number;
  pageSize: number;
  totals: ExpenseTotals;
  trucks: ExpenseOption[];
  can: { edit: boolean; loads: boolean };
}) {
  const { state, counts, rows, total, totals, trucks, can } = p;
  const pageCount = Math.max(1, Math.ceil(total / p.pageSize));
  const clear = expensesHref(state, { kind: null, truck: null, from: null, to: null });

  let body;
  if (total === 0) {
    body = filtering(state) ? (
      <EmptyState
        title="No matches"
        body="No expense matches these filters."
        action={
          <Link href={clear} className={buttonClass("secondary")}>
            Clear filters
          </Link>
        }
      />
    ) : (
      <EmptyState title="No expenses yet" body="Fuel, tolls and other costs of a truck are listed here." />
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        title="This page is past the end"
        body={`The list has ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`}
        action={
          <Link href={expensesHref(state, { page: pageCount })} className={buttonClass("secondary")}>
            Go to page {pageCount}
          </Link>
        }
      />
    );
  } else {
    body = (
      <div className="min-h-0 flex-1 overflow-auto max-md:flex-none max-md:overflow-visible">
        <table aria-label="Expenses" data-cards="" className="num w-full border-collapse text-left">
          <thead className="sticky top-0 bg-panel">
            <tr className="text-label uppercase tracking-[.06em] text-muted">
              {HEADS.map((h) => (
                <th key={h.label} scope="col" className={cx(TH, h.right && "text-right")}>
                  {h.label}
                </th>
              ))}
              <th scope="col" className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const g = r.gallons === null ? null : gallonsToThousandths(r.gallons);
              const label = `${expenseKindLabel(r.kind)} of ${formatDate(r.occurred_on)}, truck ${r.truck_unit_number}`;
              return (
                <tr key={r.id} data-row="" data-row-id={r.id}>
                  {/* A phone's card (docs/mobile.md): day, truck, kind and amount; vendor, gallons and price; driver, load, state. An empty value leaves the card. */}
                  <td data-phone="primary" className={cx(TD, "whitespace-nowrap")}>
                    {formatDate(r.occurred_on)}
                  </td>
                  <td data-phone="primary" className={cx(TD, "whitespace-nowrap font-semibold")}>
                    <PhoneWord>Truck</PhoneWord>
                    {r.truck_unit_number}
                  </td>
                  <td data-phone={r.driver_name ? "tertiary" : "hidden"} className={TD}>
                    {r.driver_name ?? <span className="text-muted">—</span>}
                  </td>
                  <td data-phone="primary" className={TD}>
                    {expenseKindLabel(r.kind)}
                  </td>
                  <td data-phone={r.vendor ? "secondary" : "hidden"} className={cx(TD, "max-w-[220px] break-words")}>
                    {r.vendor ?? <span className="text-muted">—</span>}
                  </td>
                  <td data-phone={r.state ? "tertiary" : "hidden"} className={TD}>
                    {r.state ?? <span className="text-muted">—</span>}
                  </td>
                  <td data-phone={g === null ? "hidden" : "secondary"} className={cx(TD, "text-right")}>
                    {g === null ? (
                      "—"
                    ) : (
                      <span>
                        {formatGallons(g)}
                        <span className="md:hidden"> gal</span>
                      </span>
                    )}
                  </td>
                  <td data-phone={g === null ? "hidden" : "secondary"} className={cx(TD, "text-right")}>
                    {g === null ? (
                      formatPerGallon(null)
                    ) : (
                      <span>
                        {formatPerGallon(pricePerGallonCents(r.amount_cents, g))}
                        <span className="md:hidden">/gal</span>
                      </span>
                    )}
                  </td>
                  <td data-phone="primary" data-align="right" className={cx(TD, "text-right")}>
                    {formatCents(r.amount_cents)}
                  </td>
                  <td data-phone={r.load_id && r.load_number ? "tertiary" : "hidden"} className={cx(TD, "whitespace-nowrap")}>
                    {r.load_id && r.load_number ? <PhoneWord>Load</PhoneWord> : null}
                    {r.load_id && r.load_number ? (
                      can.loads ? (
                        <Link href={`/loads?tab=all&id=${r.load_id}`} className="text-text underline-offset-2 hover:underline">
                          {r.load_number}
                        </Link>
                      ) : (
                        r.load_number
                      )
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td data-phone={can.edit ? "actions" : "hidden"} className={TD}>
                    {can.edit ? (
                      <div className="flex items-start justify-end gap-1.5 max-md:justify-start max-md:gap-2">
                        <Link href={expenseDialogHref(state, r.id)} scroll={false} aria-label={`Edit ${label}`} className={buttonClass("secondary", "sm")}>
                          Edit
                        </Link>
                        <ArchiveExpenseButton key={`${r.id}:${r.updated_at}`} id={r.id} updatedAt={r.updated_at} label={label} />
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // On a phone the whole screen scrolls as one; the pager sticks to the bottom.
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:overflow-y-auto max-md:overscroll-contain max-md:[&>*]:shrink-0">
      <Tabs
        label="Views"
        active="expenses"
        items={[
          ...ACCOUNTING_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: accountingHref(INVOICE_HOME, { tab: t.key, q: "" }) })),
          { key: "expenses", label: "Expenses", href: EXPENSES_PATH },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2 max-md:px-4">
        <FiltersSheet count={expenseFilterCount(state)}>
          <form action={EXPENSES_PATH} method="get" aria-label="Filter expenses" className="flex flex-col gap-4">
            <FilterFields state={state} trucks={trucks} stacked />
            <div className={cx("flex gap-2", DIALOG_FOOTER_PHONE)}>
              {filtering(state) ? (
                <Link href={clear} className={buttonClass("secondary")}>
                  Clear filters
                </Link>
              ) : null}
              <button type="submit" className={buttonClass("primary")}>
                Show results
              </button>
            </div>
          </form>
        </FiltersSheet>
        <form action={EXPENSES_PATH} method="get" aria-label="Filter expenses" className="flex flex-wrap items-center gap-2 max-md:hidden">
          <FilterFields state={state} trucks={trucks} />
          <button type="submit" className={buttonClass("secondary", "sm")}>
            Apply
          </button>
          {filtering(state) ? (
            <Link href={clear} className="inline-flex items-center gap-1 rounded-small px-1 text-muted hover:text-text">
              <Icon name="x" />
              Clear filters
            </Link>
          ) : null}
        </form>
        <span className="num ml-auto text-text2 max-md:order-last max-md:ml-0 max-md:basis-full" data-expense-totals="">
          {totalsLine(totals)}
        </span>
        {total > 0 ? (
          <a href={expensesExportHref(state)} download className="rounded-small px-1 text-muted hover:text-text max-md:ml-auto max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-2">
            Export
          </a>
        ) : null}
        {can.edit ? (
          <Link href={FUEL_IMPORT_PATH} className={buttonClass("secondary", "sm")}>
            Import fuel card
          </Link>
        ) : null}
        {can.edit ? (
          <Link href={expenseDialogHref(state)} scroll={false} className={buttonClass("primary", "sm")}>
            Add expense
          </Link>
        ) : null}
      </div>
      {body}
      <div className="num flex items-center gap-5 border-t border-line px-[18px] py-2 text-muted max-md:sticky max-md:bottom-0 max-md:mt-auto max-md:bg-bg max-md:px-4 max-md:py-0">
        <nav aria-label="Pages" className="ml-auto flex items-center gap-3 max-md:ml-0 max-md:w-full">
          <span className="max-md:mr-auto">
            Page {Math.min(state.page, pageCount)} of {pageCount}
          </span>
          {state.page > 1 ? (
            <Link href={expensesHref(state, { page: Math.min(state.page - 1, pageCount) })} rel="prev" className={PAGER_LINK}>
              <Icon name="chevron-left" />
              Previous
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              <Icon name="chevron-left" />
              Previous
            </span>
          )}
          {state.page < pageCount ? (
            <Link href={expensesHref(state, { page: state.page + 1 })} rel="next" className={PAGER_LINK}>
              Next
              <Icon name="chevron-right" />
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              Next
              <Icon name="chevron-right" />
            </span>
          )}
        </nav>
      </div>
    </div>
  );
}
