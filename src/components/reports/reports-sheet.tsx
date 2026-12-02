import Link from "next/link";
import { PrintButton } from "@/components/accounting/print-button";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { formatCents } from "@/lib/format/money";
import { cancelledLine, tonuLine, type Tile } from "@/lib/reports/metrics";
import { bucketLabel, rangeLabel, type Bucket, type Period, type TrendPoint } from "@/lib/reports/period";
import { breakdownColumns, breakdownOf, breakdownTotals, type BreakdownKey, type BreakdownLine } from "@/lib/reports/screen";
import type { ReportSummaryRow } from "@/types/database";

const COUNT = new Intl.NumberFormat("en-US");
const CELL = "border-b border-line px-1 py-1 text-right first:pl-0 first:text-left last:pr-0";

/**
 * The printable report (0047): US Letter, landscape, for the browser's print
 * or Save as PDF. Light colours whatever the theme; the toolbar is hidden in
 * print. The same numbers as the screen, its columns included.
 */
export function ReportsSheet(p: {
  roomName: string;
  by: BreakdownKey;
  period: Period;
  summary: ReportSummaryRow;
  tiles: Tile[];
  trend: TrendPoint[];
  bucket: Bucket;
  lines: BreakdownLine[];
  showMoney: boolean;
  backHref: string;
}) {
  const def = breakdownOf(p.by);
  const columns = breakdownColumns(p.by, p.showMoney);
  const tonu = tonuLine(p.summary);
  const cancelled = cancelledLine(p.summary);
  const total = breakdownTotals(p.lines);
  return (
    <main data-theme="light" className="print-landscape min-h-screen bg-bg text-text print:min-h-0">
      <div className="flex items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 print:hidden max-md:flex-wrap max-md:px-4">
        <Link href={p.backHref} className={buttonClass("ghost")}>
          Back to reports
        </Link>
        <PrintButton />
      </div>
      <article className="mx-auto flex max-w-[11in] flex-col gap-5 px-[0.5in] py-[0.4in] text-[11px] leading-[1.4] print:max-w-none print:p-0 max-md:not-print:px-4">
        <header className="flex items-baseline justify-between gap-6">
          <div>
            <p className="m-0 font-semibold">{p.roomName}</p>
            <h1 className="m-0 text-[20px] font-[650] tracking-[-.01em]">Report by {def.column.toLowerCase()}</h1>
          </div>
          <div className="text-right">
            <p className="m-0 font-semibold">{rangeLabel(p.period)}</p>
            <p className="m-0 text-muted">Delivered loads, compared with {rangeLabel(p.period.previous)}</p>
          </div>
        </header>
        <section aria-label="Indicators" className="grid grid-cols-5 gap-x-4 gap-y-3 max-md:not-print:grid-cols-2">
          {p.tiles.map((t) => (
            <div key={t.key}>
              <p className="m-0 text-muted">{t.label}</p>
              <p className="num m-0 text-[15px] font-[650]">{t.value}</p>
              {t.change ? <p className="num m-0 text-muted">{t.change.text} vs previous</p> : null}
              {t.note ? <p className="m-0 text-muted">{t.note}</p> : null}
            </div>
          ))}
        </section>
        {tonu ? <p className="num m-0">Revenue includes TONU of cancelled loads: {tonu}</p> : null}
        {cancelled ? <p className="num m-0">Cancelled with charges: {cancelled} (not in revenue)</p> : null}
        <div className="overflow-x-auto print:overflow-visible">
          <table aria-label={def.label} className="num w-full border-collapse text-left">
            <thead>
              <tr className="align-bottom text-muted">
                <th scope="col" className={cx(CELL, "font-normal")}>
                  {def.column}
                </th>
                {columns.map((c) => (
                  <th key={c.key} scope="col" className={cx(CELL, "font-normal")}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.lines.map((l) => (
                <tr key={l.key ?? "none"} className="break-inside-avoid">
                  <th scope="row" className={cx(CELL, "font-normal")}>
                    {l.name}
                  </th>
                  {columns.map((c) => (
                    <td key={c.key} className={CELL}>
                      {c.text(l)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="break-inside-avoid font-semibold">
                <th scope="row" className={cx(CELL, "font-semibold")}>
                  Total
                </th>
                {columns.map((c) => (
                  <td key={c.key} className={CELL}>
                    {c.text(total)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <table aria-label={`Revenue by ${p.bucket}`} className="num w-full max-w-[4in] border-collapse text-left">
          <thead>
            <tr className="text-muted">
              <th scope="col" className={cx(CELL, "font-normal")}>
                {{ day: "Day", week: "Week of", month: "Month", year: "Year" }[p.bucket]}
              </th>
              <th scope="col" className={cx(CELL, "font-normal")}>
                Loads
              </th>
              <th scope="col" className={cx(CELL, "font-normal")}>
                Revenue
              </th>
            </tr>
          </thead>
          <tbody>
            {p.trend.map((t) => (
              <tr key={t.start} className="break-inside-avoid">
                <th scope="row" className={cx(CELL, "font-normal")}>
                  {bucketLabel(t.start, p.bucket)}
                </th>
                <td className={CELL}>{COUNT.format(t.loads)}</td>
                <td className={CELL}>{formatCents(t.revenueCents, { cents: "if_any" })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </main>
  );
}
