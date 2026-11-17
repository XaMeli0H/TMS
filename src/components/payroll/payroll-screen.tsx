import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Tabs } from "@/components/ui/tabs";
import { driverTypeText } from "@/lib/drivers/model";
import { formatMiles } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import { mileFigures } from "@/lib/payroll/calc";
import { PAYROLL_TABS, settlementStatusLabel, TAB_STATUSES, WEEK_CARDS, type PayrollTab } from "@/lib/payroll/model";
import { payrollExportHref, payrollHref, payrollPrintWeekHref, stripHref, type PayrollState } from "@/lib/payroll/screen";
import { signedCents } from "@/lib/payroll/sheet";
import { payDayOf, usDate, weekEndOf, weekLabel, weekNumberOf, weekStrip } from "@/lib/payroll/week";
import type { PayrollUnsettledRow, SettlementListRow, SettlementStatus } from "@/types/database";
import { BuildSettlements } from "./build-settlements";
import { WeekStripScroller } from "./week-strip-scroller";

// Headers may wrap ("Fuel surcharge", "Settlement date") so seventeen columns fit a 1440 screen; cells never do.
// The settlement, the driver and the state come first, so they stay on screen at 1280 px while the
// money columns scroll inside the table's box (QA MON-4, MON-9).
const TH = "border-b border-line px-1.5 py-2 align-bottom font-normal first:pl-[18px] last:pr-[18px]";
const TD = "border-b border-line px-1.5 py-2 align-top whitespace-nowrap first:pl-[18px] last:pr-[18px]";
const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text max-md:min-w-11 max-md:justify-center max-md:px-0";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50 max-md:min-w-11 max-md:justify-center max-md:px-0";
/** Older / Newer: the chevron alone on a phone (the link keeps its name). */
const PAGER_WORD = "max-md:hidden";
/** A link of the header line (Export, Print week): a 44px target on a phone. */
const BAR_LINK = "rounded-small px-1 text-muted hover:text-text max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-2";
/** A word that names a bare value on the phone's card ("1,633 mi"). */
const PhoneWord = ({ children }: { children: string }) => <span className="text-muted md:hidden">{children} </span>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The state as a pill: draft neutral, approved waits for payment, paid is done, void is struck out. */
export function SettlementStatusPill({ status }: { status: SettlementStatus }) {
  const tone = status === "paid" ? "ok" : status === "approved" ? "warn" : status === "void" ? "bad" : "neutral";
  return <Pill tone={tone}>{settlementStatusLabel(status)}</Pill>;
}

/**
 * The totals line of a tab: "8 settlements · Driver pay $4,200.00 · Settlement
 * $3,950.00 · 1 void". The count and the sums are of the same settlements (not
 * void); void ones are counted apart and never summed (QA MON-4).
 */
export function payrollTotalsText(rows: readonly SettlementListRow[]): string {
  const live = rows.filter((r) => r.status !== "void");
  const voided = rows.length - live.length;
  const gross = live.reduce((a, r) => a + r.gross_cents, 0);
  const net = live.reduce((a, r) => a + r.net_cents, 0);
  const parts = [plural(live.length, "settlement", "settlements"), `Driver pay ${formatCents(gross)}`, `Settlement ${formatCents(net)}`];
  if (voided > 0) parts.push(`${voided} void`);
  return parts.join(" · ");
}

const EMPTY: Record<PayrollTab, { title: string; body: string }> = {
  draft: { title: "No drafts", body: "Build settlements to draft this week's pay for every driver with delivered loads." },
  approved: { title: "Nothing approved", body: "Approved settlements wait here until they are paid." },
  paid: { title: "Nothing paid", body: "Settlements marked paid are listed here." },
  all: { title: "No settlements this week", body: "Build settlements to draft this week's pay." },
};

/**
 * The Payroll screen (Phase 10): the week strip (newest first, with older
 * and newer pages), the tabs of the chosen week with counts, the actions
 * (Build settlements for payroll edit, Export, Print week), the table in the
 * columns of the office's weekly payroll sheet, and the drivers with
 * something to pay but no settlement yet. A driver's name opens the
 * settlement's card (`?id=`). `today` is todayIn of the room.
 */
export function PayrollScreen(p: {
  state: PayrollState;
  rows: SettlementListRow[];
  unsettled: PayrollUnsettledRow[];
  canEdit: boolean;
  today: string;
  selectedId: string | null;
}) {
  const { state, rows, unsettled, canEdit, today, selectedId } = p;
  const counts = Object.fromEntries(PAYROLL_TABS.map((t) => [t.key, rows.filter((r) => TAB_STATUSES[t.key].includes(r.status)).length])) as Record<PayrollTab, number>;
  const shown = rows.filter((r) => TAB_STATUSES[state.tab].includes(r.status));
  const live = rows.filter((r) => r.status !== "void");
  const older = stripHref(state, -1, today);
  const newer = stripHref(state, 1, today);

  let body: ReactNode;
  if (shown.length === 0) {
    body = <EmptyState {...EMPTY[state.tab]} />;
  } else {
    body = (
      <div className="min-h-0 min-w-0 flex-1 overflow-auto max-md:flex-none max-md:overflow-visible">
        {/* A phone's card (docs/mobile.md): number, driver, state and the settlement; type, miles and rate; driver pay and adjustments. A tap on the card opens it. */}
        <table data-cards="" className="num w-full border-collapse text-left">
          <thead className="sticky top-0 bg-panel">
            <tr className="text-label uppercase tracking-[.06em] text-muted">
              <th scope="col" className={TH}>Settlement #</th>
              <th scope="col" className={TH}>Driver #</th>
              <th scope="col" className={TH}>Driver</th>
              <th scope="col" className={TH}>Status</th>
              <th scope="col" className={TH}>Type</th>
              <th scope="col" className={`${TH} text-right`}>$/mi</th>
              <th scope="col" className={`${TH} text-right`}>Miles</th>
              <th scope="col" className={`${TH} text-right`}>% loaded</th>
              <th scope="col" className={`${TH} text-right`}>% empty</th>
              <th scope="col" className={`${TH} text-right`}>Linehaul</th>
              <th scope="col" className={`${TH} text-right`}>Detention</th>
              <th scope="col" className={`${TH} text-right`}>Fuel surcharge</th>
              <th scope="col" className={`${TH} text-right`}>Driver pay</th>
              <th scope="col" className={`${TH} text-right`}>Adjustments</th>
              <th scope="col" className={`${TH} text-right`}>Settlement</th>
              <th scope="col" className={TH}>Settlement date</th>
              <th scope="col" className={TH}>Sent</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const f = mileFigures(r);
              return (
                <tr key={r.id} data-row="" data-row-id={r.id} aria-selected={r.id === selectedId || undefined} className={cx(r.id === selectedId && "bg-hover", r.status === "void" && "text-muted", "max-md:relative")}>
                  <td data-phone="primary" className={TD}>
                    {r.settlement_number}
                  </td>
                  <td data-phone-break="" aria-hidden="true" className="hidden" />
                  <td data-phone-break="3" aria-hidden="true" className="hidden" />
                  <td data-phone="hidden" className={TD}>
                    {r.driver_number}
                  </td>
                  {/* On a phone the name gives way (ends in "…") so the number, the state and the amount keep one line. */}
                  <td data-phone="primary" title={r.driver_name} className={`${TD} font-semibold max-md:flex-[1_1_0%]!`}>
                    <Link
                      href={payrollHref(state, {}, { id: r.id })}
                      scroll={false}
                      className="text-text underline-offset-2 hover:underline max-md:after:absolute max-md:after:inset-0 max-md:after:content-['']"
                    >
                      {r.driver_name}
                    </Link>
                  </td>
                  <td data-phone="primary" className={TD}>
                    <SettlementStatusPill status={r.status} />
                  </td>
                  <td data-phone="secondary" className={`${TD} text-text2`}>
                    {driverTypeText(r.driver_type)}
                  </td>
                  <td data-phone={f.centsPerMile === null ? "hidden" : "secondary"} className={`${TD} text-right`}>
                    {f.centsPerMile === null ? (
                      "—"
                    ) : (
                      <span>
                        {formatCents(f.centsPerMile)}
                        <span className="md:hidden">/mi</span>
                      </span>
                    )}
                  </td>
                  <td data-phone="secondary" className={`${TD} text-right`}>
                    <span>
                      {formatMiles(r.loaded_mi + r.empty_mi)}
                      <span className="md:hidden"> mi</span>
                    </span>
                  </td>
                  <td data-phone="hidden" className={`${TD} text-right`}>{f.loadedPct === null ? "—" : `${f.loadedPct.toFixed(1)}%`}</td>
                  <td data-phone="hidden" className={`${TD} text-right`}>{f.emptyPct === null ? "—" : `${f.emptyPct.toFixed(1)}%`}</td>
                  <td data-phone="hidden" className={`${TD} text-right`}>{formatCents(r.linehaul_cents)}</td>
                  <td data-phone="hidden" className={`${TD} text-right`}>{formatCents(r.detention_cents)}</td>
                  <td data-phone="hidden" className={`${TD} text-right`}>{formatCents(r.fuel_surcharge_cents)}</td>
                  <td data-phone="tertiary" className={`${TD} text-right`}>
                    <PhoneWord>Driver pay</PhoneWord>
                    {formatCents(r.gross_cents)}
                  </td>
                  <td data-phone="tertiary" className={`${TD} text-right`}>
                    <PhoneWord>Adjustments</PhoneWord>
                    {signedCents(r.adjustments_cents)}
                  </td>
                  <td data-phone="primary" data-align="right" className={`${TD} text-right font-semibold`}>
                    {signedCents(r.net_cents)}
                  </td>
                  <td data-phone="hidden" className={TD}>
                    {usDate(r.pay_on)}
                  </td>
                  <td data-phone="hidden" className={TD}>
                    {r.sent_at ? "Sent" : <span className="text-muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // On a phone the whole screen scrolls as one (the strip and the bars would leave the list a sliver).
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col max-md:overflow-y-auto max-md:overscroll-contain max-md:[&>*]:shrink-0">
      {/* Older and Newer sit outside the cards' scroll box: a narrow screen scrolls the cards, never them (QA MON-4). */}
      <nav aria-label="Weeks" className="flex min-w-0 items-stretch gap-2 border-b border-line px-[18px] py-2 max-md:gap-0 max-md:px-0">
        {older ? (
          <Link href={older} className={`${PAGER_LINK} shrink-0`} aria-label="Older weeks">
            <Icon name="chevron-left" />
            <span aria-hidden="true" className={PAGER_WORD}>
              Older
            </span>
          </Link>
        ) : (
          <span aria-hidden="true" className={`${PAGER_OFF} shrink-0`}>
            <Icon name="chevron-left" />
            <span className={PAGER_WORD}>Older</span>
          </span>
        )}
        <WeekStripScroller week={state.week} className="flex min-w-0 flex-1 items-stretch gap-2 overflow-x-auto max-md:snap-x max-md:snap-mandatory max-md:overscroll-x-contain max-md:[scrollbar-width:none]">
          {weekStrip(state.weeks, WEEK_CARDS).map((w) => {
            const on = w === state.week;
            return (
              <Link
                key={w}
                href={payrollHref(state, { week: w })}
                aria-current={on ? "page" : undefined}
                aria-label={weekLabel(w)}
                className={cx("num flex min-w-[168px] shrink-0 flex-col rounded-control border px-3 py-1.5 max-md:min-w-[156px] max-md:snap-center", on ? "border-text bg-hover" : "border-line hover:bg-hover")}
              >
                <span className="font-semibold">Week #{weekNumberOf(w)}</span>
                <span className="text-text2">
                  {usDate(w)} – {usDate(weekEndOf(w))}
                </span>
                <span className="text-muted">Due {usDate(payDayOf(w))}</span>
              </Link>
            );
          })}
        </WeekStripScroller>
        {newer ? (
          <Link href={newer} className={`${PAGER_LINK} shrink-0`} aria-label="Newer weeks">
            <span aria-hidden="true" className={PAGER_WORD}>
              Newer
            </span>
            <Icon name="chevron-right" />
          </Link>
        ) : (
          <span aria-hidden="true" className={`${PAGER_OFF} shrink-0`}>
            <span className={PAGER_WORD}>Newer</span>
            <Icon name="chevron-right" />
          </span>
        )}
      </nav>
      <Tabs label="Views" active={state.tab} items={PAYROLL_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: payrollHref(state, { tab: t.key }) }))} />
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-[18px] py-2 max-md:px-4">
        <h2 className="m-0 text-text2 font-normal max-md:basis-full">{weekLabel(state.week)}</h2>
        <span className="num ml-auto text-text2 max-md:ml-0 max-md:basis-full">{payrollTotalsText(shown)}</span>
        {shown.length > 0 ? (
          <a href={payrollExportHref(state)} download className={BAR_LINK}>
            Export
          </a>
        ) : null}
        {live.length > 0 ? (
          <Link href={payrollPrintWeekHref(state.week)} className={BAR_LINK}>
            Print week
          </Link>
        ) : null}
        {canEdit ? <BuildSettlements key={state.week} week={state.week} disabled={state.week > today} /> : null}
      </div>
      {unsettled.length > 0 ? (
        <section aria-labelledby="payroll-unsettled" className="border-b border-line px-[18px] py-2">
          <h3 id="payroll-unsettled" className="m-0 mb-1 text-label uppercase tracking-[.06em] text-muted">
            Not built yet
          </h3>
          <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0">
            {unsettled.map((u) => (
              <li key={u.driver_id} className="num">
                <span className="font-semibold">{u.driver_number}</span> {u.driver_name}
                <span className="text-muted">
                  {` · ${[u.loads_count > 0 ? plural(u.loads_count, "load", "loads") : null, u.items_count > 0 ? plural(u.items_count, "amount", "amounts") : null].filter(Boolean).join(", ")}`}
                </span>{" "}
                {u.has_terms ? <span className="text-text2">Not built</span> : <Pill tone="warn">No pay terms</Pill>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {body}
      {shown.length === 0 && canEdit ? (
        <p className="m-0 px-[18px] pb-3 text-secondary text-muted">
          Drivers need pay terms first: open a driver and add them in the Pay section. <Link href="/drivers" className={buttonClass("ghost", "sm")}>Drivers</Link>
        </p>
      ) : null}
    </div>
  );
}
