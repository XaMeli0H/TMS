import Link from "next/link";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/accounting/print-button";
import { buttonClass } from "@/components/ui/button";
import { driverTypeText } from "@/lib/drivers/model";
import { formatDate } from "@/lib/format/datetime";
import { formatMiles } from "@/lib/format/distance";
import { driverPaymentMethodLabel, payMethodLabel } from "@/lib/payroll/model";
import { groupLines, lineDetail, lineFormula, lineTitle, signedCents, type ShownLine } from "@/lib/payroll/sheet";
import { usDate, weekLabel } from "@/lib/payroll/week";
import type { SettlementListRow } from "@/types/database";

const LABEL = "m-0 mb-1 text-label uppercase tracking-[.07em] text-muted";
const CELL = "border-b border-line py-1.5";
// On a phone's screen (docs/mobile.md; `max-md:not-print:`, so paper is never touched: a printed US Letter page is
// narrower than 768px too) the sheet reads in one column: each line's formula under its name, the amount at the right.
const ROW_PHONE = "max-md:not-print:grid max-md:not-print:grid-cols-[minmax(0,1fr)_auto] max-md:not-print:gap-x-3 max-md:not-print:border-b max-md:not-print:border-line max-md:not-print:py-1.5";
const CELL_PHONE = "max-md:not-print:border-0 max-md:not-print:py-0 max-md:not-print:pr-0";

function LineTable({ id, title, lines }: { id: string; title: string; lines: ShownLine[] }) {
  if (lines.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={LABEL}>
        {title}
      </h2>
      <table className="num w-full border-collapse text-left">
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={ROW_PHONE}>
              <td className={`${CELL} pr-4 ${CELL_PHONE} max-md:not-print:col-start-1 max-md:not-print:row-start-1`}>
                <div>{lineTitle(l)}</div>
                {lineDetail(l) ? <div className="text-text2">{lineDetail(l)}</div> : null}
              </td>
              <td className={`${CELL} pr-4 text-text2 ${CELL_PHONE} max-md:not-print:col-start-1 max-md:not-print:row-start-2`}>{lineFormula(l)}</td>
              <td className={`${CELL} whitespace-nowrap text-right ${CELL_PHONE} max-md:not-print:col-start-2 max-md:not-print:row-start-1`}>{signedCents(l.amount_cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * One settlement as the driver gets it (Phase 10), on US Letter: the
 * carrier, the driver, the week and pay day, the lines in three groups with
 * their formulas, the totals; a Paid or Void mark. Each sheet starts a new
 * printed page, so the week's print puts every settlement on its own pages.
 * All text is rendered as text.
 */
export function SettlementSheet({ s, lines, carrier }: { s: SettlementListRow; lines: ShownLine[]; carrier: string }) {
  const g = groupLines(lines);
  const idp = `sheet-${s.id}`;
  return (
    <article aria-label={`Settlement ${s.settlement_number}`} className="mx-auto flex max-w-[8.5in] flex-col gap-5 px-[0.6in] py-[0.5in] text-[12px] leading-[1.45] break-after-page print:max-w-none print:p-0 max-md:not-print:px-4 max-md:not-print:py-5 max-md:not-print:text-[14px]">
      <header className="flex items-start justify-between gap-6 max-md:not-print:flex-col max-md:not-print:gap-3">
        <div className="min-w-0">
          <p className="m-0 font-semibold">{carrier}</p>
          <p className="m-0 mt-2 text-[14px] font-semibold">{s.driver_name}</p>
          <p className="m-0 text-text2">
            {s.driver_number} · {driverTypeText(s.driver_type)} · {payMethodLabel(s.pay_method)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-right max-md:not-print:items-start max-md:not-print:text-left">
          <h1 className="m-0 text-[20px] font-[650] tracking-[-.01em]">
            Settlement <span className="num whitespace-nowrap">{s.settlement_number}</span>
          </h1>
          <p className="num m-0 text-text2">{weekLabel(s.week_start)}</p>
          {s.status === "paid" ? (
            <div role="status" className="rounded-small border-2 border-ok px-3 py-1 text-ok">
              <div className="text-[16px] font-[750] uppercase tracking-[.12em]">Paid</div>
              <div className="num text-secondary">
                {[s.paid_on ? formatDate(s.paid_on) : null, s.payment_method ? driverPaymentMethodLabel(s.payment_method) : null, s.payment_reference].filter(Boolean).join(" · ")}
              </div>
            </div>
          ) : null}
          {s.status === "void" ? (
            <div role="status" className="max-w-[3in] rounded-small border-2 border-bad px-3 py-1 text-bad">
              <div className="text-[16px] font-[750] uppercase tracking-[.12em]">Void</div>
              <div className="break-words text-secondary">{s.void_note}</div>
            </div>
          ) : null}
          {s.status === "draft" ? <p className="m-0 font-semibold text-warn">Draft</p> : null}
        </div>
      </header>
      <p className="num m-0 text-text2">
        {s.loads_count} {s.loads_count === 1 ? "load" : "loads"} · {formatMiles(s.loaded_mi)} loaded mi · {formatMiles(s.empty_mi)} empty mi
      </p>
      <LineTable id={`${idp}-loads`} title="Loads" lines={g.loads} />
      <LineTable id={`${idp}-escrow`} title="Escrow" lines={g.escrow} />
      <LineTable id={`${idp}-items`} title="Advances, deductions and reimbursements" lines={g.items} />
      <table className="num ml-auto w-[3.2in] border-collapse text-left max-md:not-print:w-full">
        <tbody>
          <tr>
            <th scope="row" className="py-1 font-normal text-text2">Driver pay</th>
            <td className="py-1 text-right">{signedCents(s.gross_cents)}</td>
          </tr>
          <tr>
            <th scope="row" className="py-1 font-normal text-text2">Adjustments</th>
            <td className="py-1 text-right">{signedCents(s.adjustments_cents)}</td>
          </tr>
          <tr className="text-[14px] font-[700]">
            <th scope="row" className="border-t border-text2 pt-2 text-left">Net pay</th>
            <td className="border-t border-text2 pt-2 text-right">{signedCents(s.net_cents)}</td>
          </tr>
          <tr>
            <th scope="row" className="py-1 font-normal text-text2">Pay day</th>
            <td className="py-1 text-right">{usDate(s.pay_on)}</td>
          </tr>
        </tbody>
      </table>
    </article>
  );
}

/** The print pages' frame: light colours whatever the theme, no app shell; the toolbar (back, Print) is hidden in print. */
export function SheetFrame({ backHref, children }: { backHref: string; children: ReactNode }) {
  return (
    <main data-theme="light" className="min-h-screen bg-bg text-text print:min-h-0">
      <div className="flex items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 print:hidden max-md:px-4">
        <Link href={backHref} className={buttonClass("ghost")}>
          Back to payroll
        </Link>
        <PrintButton />
      </div>
      {children}
    </main>
  );
}
