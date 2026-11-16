import Link from "next/link";
import type { ReactNode } from "react";
import { invoiceHref, overdueText } from "@/components/loads/load-billing";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { FIELD_CLASS } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Tabs } from "@/components/ui/tabs";
import { daysOverdue, invoiceAgeDays, isOverdue } from "@/lib/accounting/dates";
import { ACCOUNTING_TABS, paymentMethodLabel, type AccountingTab } from "@/lib/accounting/model";
import { INVOICE_PAPERS, missingFromRow, PAPER_WORDS } from "@/lib/accounting/papers";
import { qboExportState } from "@/lib/accounting/qbo";
import { invoiceOffers } from "@/lib/accounting/rules";
import { accountingExportHref, accountingHref, ACCOUNTING_PATH, MAX_ACCOUNTING_SEARCH, type AccountingState } from "@/lib/accounting/screen";
import type { TabTotals } from "@/lib/accounting/totals";
import { EXPENSES_PATH } from "@/lib/expenses/model";
import { POD_STATE_LABELS } from "@/lib/documents/pod";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { AccountingReadyRow, InvoiceListRow } from "@/types/database";
import { CreateInvoiceAction, InvoiceActions } from "./invoice-forms";
import { QboExport } from "./qbo-export";

const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50";
const FILTER_LINK = "rounded-small px-2 py-0.5 text-text2 hover:text-text";
const FILTER_ON = "bg-raised font-semibold text-text";
const TH = "border-b border-line px-2 py-2 font-normal first:pl-[18px] last:pr-[18px]";
const TD = "border-b border-line px-2 py-2 align-top first:pl-[18px] last:pr-[18px]";
/**
 * The essential columns (number, customer, amount, the actions) stay on screen
 * at 1024 and 1280 px (QA MON-9): secondary ones show from a wider screen up
 * (WIDE: 1280 px, WIDEST: 1536 px), the table scrolls inside its box, and the
 * actions column sticks to the right edge.
 */
const WIDE = "hidden xl:table-cell";
const WIDEST = "hidden 2xl:table-cell";
const STICKY = "sticky right-0 z-[1] border-l bg-panel";

export type AccountingData =
  | { tab: "ready"; rows: AccountingReadyRow[]; total: number; page: number; pageSize: number }
  | { tab: Exclude<AccountingTab, "ready">; rows: InvoiceListRow[]; total: number; page: number; pageSize: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const place = (city: string | null, state: string | null) => (city ? [city, state].filter(Boolean).join(", ") : "—");

/** The totals line of a tab ("3 invoices · $9,000.00 open · 1 overdue · $2,000.00"). */
export function totalsText(tab: AccountingTab, t: TabTotals): string {
  const sum = formatCents(t.total_cents);
  if (tab === "ready") return `${plural(t.count, "load", "loads")} · ${sum} to invoice`;
  const head = `${plural(t.count, "invoice", "invoices")} · ${sum}`;
  if (tab === "billed") return `${head} open${t.overdue_count > 0 ? ` · ${t.overdue_count} overdue · ${formatCents(t.overdue_cents)}` : ""}`;
  if (tab === "paid") return `${head} paid`;
  return head;
}

const EMPTY: Record<AccountingTab, { title: string; body: string }> = {
  ready: { title: "Nothing to invoice", body: "Delivered loads moved to Ready to bill wait here for their invoice." },
  billed: { title: "No open invoices", body: "Invoices that are issued and not paid yet are listed here." },
  paid: { title: "No paid invoices", body: "Invoices marked paid are listed here." },
  void: { title: "No void invoices", body: "Voided invoices are kept here with their reason." },
};

/**
 * The invoice's QuickBooks file mark (0022): "In QuickBooks file <date>" once
 * it went into a file downloaded by an accounting editor, and "Changed after
 * export" when it was voided or otherwise changed since (qboExportState).
 */
function QboMark({ row, tz }: { row: InvoiceListRow; tz: string }) {
  const s = qboExportState(row);
  if (s === "not_exported" || !row.qbo_exported_at) return null;
  return (
    <div className="pt-0.5 text-secondary font-normal text-muted">
      In QuickBooks file {formatDate(row.qbo_exported_at, tz)}
      {s === "changed" ? (
        <div className="pt-0.5">
          <Pill tone="warn">Changed after export</Pill>
        </div>
      ) : null}
    </div>
  );
}

/** The load's card (loads view), or the plain number. */
function LoadNumber({ id, number, canOpen }: { id: string; number: string; canOpen: boolean }) {
  return canOpen ? (
    <Link href={`/loads?tab=all&id=${id}`} className="text-text underline-offset-2 hover:underline">
      {number}
    </Link>
  ) : (
    <>{number}</>
  );
}

function OpenInvoice({ id, number }: { id: string; number: string }) {
  return (
    <Link href={invoiceHref(id)} className={buttonClass("secondary", "sm")} aria-label={`Open ${number}`}>
      Open
    </Link>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex min-w-[200px] flex-wrap items-center justify-end gap-1.5">{children}</div>;
}

/**
 * The papers an invoice needs, one line each (company rules): "Rate
 * confirmation ✓", "BOL ✓", the POD as before ("POD ✓", "POD pending"); a
 * missing one as "No BOL" in the warning tone. Create invoice refuses a load
 * with a line missing.
 */
function Papers({ row }: { row: AccountingReadyRow }) {
  const missing = missingFromRow(row.documents_missing);
  return (
    <ul aria-label={`Documents of ${row.load_number}`} className="m-0 list-none p-0">
      {INVOICE_PAPERS.map((p) => {
        const has = !missing.includes(p);
        const words = PAPER_WORDS[p];
        const text = !has ? `No ${words}` : p === "pod" ? POD_STATE_LABELS[row.pod_state] : `${words.charAt(0).toUpperCase()}${words.slice(1)} ✓`;
        return (
          <li key={p} className={has && (p !== "pod" || row.pod_state === "accepted") ? "text-text2" : "text-warn"}>
            {text}
          </li>
        );
      })}
    </ul>
  );
}

function ReadyTable({ rows, can, today, tz }: { rows: AccountingReadyRow[]; can: { edit: boolean; loads: boolean }; today: string; tz: string }) {
  return (
    <table className="num w-full border-collapse text-left">
      <thead className="sticky top-0 bg-panel">
        <tr className="text-label uppercase tracking-[.06em] text-muted">
          <th scope="col" className={TH}>Load</th>
          <th scope="col" className={TH}>Customer</th>
          <th scope="col" className={`${TH} ${WIDEST}`}>Route</th>
          <th scope="col" className={`${TH} ${WIDE}`}>Delivered</th>
          <th scope="col" className={TH}>Documents</th>
          <th scope="col" className={`${TH} text-right`}>Amount</th>
          <th scope="col" className={`${TH} ${STICKY}`}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-row="" data-row-id={r.id}>
            <td className={`${TD} whitespace-nowrap font-semibold`}>
              <LoadNumber id={r.id} number={r.load_number} canOpen={can.loads} />
              {r.voided_count > 0 ? <div className="text-secondary font-normal text-muted">{plural(r.voided_count, "void invoice", "void invoices")}</div> : null}
            </td>
            <td className={TD}>
              {r.customer_name}
              {r.customer_ref ? <div className="text-secondary text-muted">Ref {r.customer_ref}</div> : null}
            </td>
            <td className={`${TD} ${WIDEST} text-text2`}>
              {place(r.first_pickup_city, r.first_pickup_state)} to {place(r.last_delivery_city, r.last_delivery_state)}
            </td>
            <td className={`${TD} ${WIDE} whitespace-nowrap`}>{r.delivered_at ? formatDate(r.delivered_at, tz) : "—"}</td>
            <td className={`${TD} whitespace-nowrap`}>
              <Papers row={r} />
            </td>
            <td className={`${TD} whitespace-nowrap text-right`}>{formatCents(r.total_cents)}</td>
            <td className={`${TD} ${STICKY}`}>
              <Actions>{can.edit ? <CreateInvoiceAction key={`${r.id}:${r.updated_at}`} load={r} today={today} missing={missingFromRow(r.documents_missing)} /> : null}</Actions>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function InvoiceTable({ tab, rows, can, today, tz }: { tab: Exclude<AccountingTab, "ready">; rows: InvoiceListRow[]; can: { edit: boolean; loads: boolean }; today: string; tz: string }) {
  const heads: { label: string; right?: boolean; at?: string }[] = [
    { label: "Invoice" },
    { label: "Customer" },
    { label: "Load", at: WIDEST },
    { label: "Invoice date", at: WIDE },
    ...(tab === "billed" ? [{ label: "Due" }, { label: "Days", right: true, at: WIDEST }] : []),
    ...(tab === "paid" ? [{ label: "Paid on" }, { label: "Payment", at: WIDE }] : []),
    ...(tab === "void" ? [{ label: "Voided" }, { label: "Reason", at: WIDE }] : []),
    { label: "Amount", right: true },
  ];
  return (
    <table className="num w-full border-collapse text-left">
      <thead className="sticky top-0 bg-panel">
        <tr className="text-label uppercase tracking-[.06em] text-muted">
          {heads.map((h) => (
            <th key={h.label} scope="col" className={cx(TH, h.right && "text-right", h.at)}>
              {h.label}
            </th>
          ))}
          <th scope="col" className={`${TH} ${STICKY}`}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const offers = invoiceOffers(r, can.edit);
          const overdue = isOverdue(r, today);
          return (
            <tr key={r.id} data-row="" data-row-id={r.id}>
              <td className={`${TD} whitespace-nowrap font-semibold`}>
                {r.invoice_number}
                <QboMark row={r} tz={tz} />
              </td>
              <td className={TD}>
                {r.customer_name}
                {r.customer_ref ? <div className="text-secondary text-muted">Ref {r.customer_ref}</div> : null}
              </td>
              <td className={`${TD} ${WIDEST} whitespace-nowrap`}>
                <LoadNumber id={r.load_id} number={r.load_number} canOpen={can.loads} />
              </td>
              <td className={`${TD} ${WIDE} whitespace-nowrap`}>{formatDate(r.issued_on)}</td>
              {tab === "billed" ? (
                <>
                  <td className={`${TD} whitespace-nowrap`}>
                    {formatDate(r.due_on)}
                    {overdue ? (
                      <div className="pt-0.5">
                        <Pill tone="bad">{overdueText(daysOverdue(r, today))}</Pill>
                      </div>
                    ) : null}
                  </td>
                  <td className={`${TD} ${WIDEST} text-right`}>{invoiceAgeDays(r.issued_on, today)}</td>
                </>
              ) : null}
              {tab === "paid" ? (
                <>
                  <td className={`${TD} whitespace-nowrap`}>{r.paid_on ? formatDate(r.paid_on) : "—"}</td>
                  <td className={`${TD} ${WIDE}`}>
                    {r.payment_method ? paymentMethodLabel(r.payment_method) : "—"}
                    {r.payment_reference ? <div className="text-secondary text-muted">{r.payment_reference}</div> : null}
                  </td>
                </>
              ) : null}
              {tab === "void" ? (
                <>
                  <td className={`${TD} whitespace-nowrap`}>{r.voided_at ? formatDate(r.voided_at, tz) : "—"}</td>
                  <td className={`${TD} ${WIDE} max-w-[280px] break-words text-text2`}>{r.void_reason ?? "—"}</td>
                </>
              ) : null}
              <td className={`${TD} whitespace-nowrap text-right`}>{formatCents(r.total_cents)}</td>
              <td className={`${TD} ${STICKY}`}>
                <Actions>
                  <OpenInvoice id={r.id} number={r.invoice_number} />
                  {offers.markPaid || offers.void ? (
                    <InvoiceActions key={`${r.id}:${r.load_updated_at}`} invoice={r} loadVersion={r.load_updated_at} offers={offers} today={today} />
                  ) : null}
                </Actions>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The Accounting screen (Phase 5): the tabs with their counts, the quick
 * search, the tab's totals over every row, the table of the page and the CSV
 * export of an invoice tab. Ready to bill lists the loads waiting for their
 * invoice; Billed, Paid and Void list invoices. Accounting editors
 * (`can.edit`) get Create invoice, Mark paid and Void; everyone here gets
 * Open (the printable invoice), and a load's number opens its card for
 * people with loads view (`can.loads`). `today` is todayIn of the room, `tz`
 * its zone.
 */
export function AccountingScreen(p: {
  state: AccountingState;
  counts: Record<AccountingTab, number>;
  totals: TabTotals;
  data: AccountingData;
  can: { edit: boolean; loads: boolean };
  today: string;
  tz: string;
}) {
  const { state, counts, totals, data, can, today, tz } = p;
  const exportHref = accountingExportHref(state);
  const pageCount = Math.max(1, Math.ceil(data.total / data.pageSize));
  const searching = state.q !== "";

  let body: ReactNode;
  if (data.total === 0) {
    body = searching ? (
      <EmptyState
        title="No matches"
        body={`Nothing in ${ACCOUNTING_TABS.find((t) => t.key === state.tab)!.label} matches “${state.q}”.`}
        action={
          <Link href={accountingHref(state, { q: "" })} className={buttonClass("secondary")}>
            Clear search
          </Link>
        }
      />
    ) : state.tab === "billed" && state.qbo === "new" ? (
      <EmptyState
        title="Everything is exported"
        body="Every open invoice is already in a QuickBooks file."
        action={
          <Link href={accountingHref(state, { qbo: null })} className={buttonClass("secondary")}>
            Show all open invoices
          </Link>
        }
      />
    ) : (
      <EmptyState {...EMPTY[state.tab]} />
    );
  } else if (data.rows.length === 0) {
    body = (
      <EmptyState
        title="This page is past the end"
        body={`The list has ${plural(pageCount, "page", "pages")}.`}
        action={
          <Link href={accountingHref(state, { page: pageCount })} className={buttonClass("secondary")}>
            Go to page {pageCount}
          </Link>
        }
      />
    );
  } else {
    body = (
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {data.tab === "ready" ? <ReadyTable rows={data.rows} can={can} today={today} tz={tz} /> : <InvoiceTable tab={data.tab} rows={data.rows} can={can} today={today} tz={tz} />}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs
        label="Views"
        active={state.tab}
        items={[
          ...ACCOUNTING_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: accountingHref(state, { tab: t.key, q: "" }) })),
          // Truck expenses (Phase 11): their own page, the last tab.
          { key: "expenses", label: "Expenses", href: EXPENSES_PATH },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2">
        <form action={ACCOUNTING_PATH} method="get" role="search" aria-label="Search invoices" className="flex items-center gap-2">
          {state.tab !== "ready" ? <input type="hidden" name="tab" value={state.tab} /> : null}
          {state.tab === "billed" && state.qbo === "new" ? <input type="hidden" name="qbo" value="new" /> : null}
          <input
            key={`q${state.q}`}
            type="search"
            name="q"
            aria-label="Search by invoice, load, customer or reference"
            title="Search by invoice, load, customer or reference"
            placeholder="Search invoices"
            defaultValue={state.q}
            maxLength={MAX_ACCOUNTING_SEARCH}
            className={`${FIELD_CLASS} w-[280px] py-1`}
          />
          <button type="submit" className={buttonClass("secondary", "sm")}>
            Search
          </button>
        </form>
        {searching ? (
          <span className="inline-flex items-center gap-1.5 rounded-small border border-line bg-raised px-[9px] py-1 text-text2">
            Search: {state.q}
            <Link href={accountingHref(state, { q: "" })} aria-label="Clear search" className="text-muted hover:text-text">
              <Icon name="x" />
            </Link>
          </span>
        ) : null}
        <span className="num ml-auto text-text2">
          {totalsText(state.tab, totals)}
        </span>
        {exportHref && data.total > 0 ? (
          <a href={exportHref} download className="rounded-small px-1 text-muted hover:text-text">
            Export
          </a>
        ) : null}
      </div>
      {state.tab === "billed" || state.tab === "paid" ? (
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2 border-b border-line px-[18px] py-2">
          {state.tab === "billed" ? (
            <nav aria-label="QuickBooks filter" className="flex items-center gap-1 pt-1">
              <Link href={accountingHref(state, { qbo: null })} aria-current={state.qbo !== "new" ? "page" : undefined} className={`${FILTER_LINK} ${state.qbo !== "new" ? FILTER_ON : ""}`}>
                All open
              </Link>
              <Link href={accountingHref(state, { qbo: "new" })} aria-current={state.qbo === "new" ? "page" : undefined} className={`${FILTER_LINK} ${state.qbo === "new" ? FILTER_ON : ""}`}>
                Not exported yet
              </Link>
            </nav>
          ) : null}
          {data.total > 0 ? <QboExport key={accountingHref(state, { page: 1 })} state={state} canEdit={can.edit} /> : null}
        </div>
      ) : null}
      {body}
      <div className="num flex items-center gap-5 border-t border-line px-[18px] py-2 text-muted">
        <nav aria-label="Pages" className="ml-auto flex items-center gap-3">
          <span>
            Page {Math.min(state.page, pageCount)} of {pageCount}
          </span>
          {state.page > 1 ? (
            <Link href={accountingHref(state, { page: Math.min(state.page - 1, pageCount) })} rel="prev" className={PAGER_LINK}>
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
            <Link href={accountingHref(state, { page: state.page + 1 })} rel="next" className={PAGER_LINK}>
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
