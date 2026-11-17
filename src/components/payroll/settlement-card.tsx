import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { formatDate, formatDayTime } from "@/lib/format/datetime";
import { driverPaymentMethodLabel, payMethodLabel } from "@/lib/payroll/model";
import { settlementSheetHref } from "@/lib/payroll/screen";
import { groupLines, lineDetail, lineFormula, lineTitle, signedCents, type ShownLine } from "@/lib/payroll/sheet";
import { isEditable } from "@/lib/payroll/status-machine";
import { weekLabel } from "@/lib/payroll/week";
import type { PayrollLoadOption, SettlementListRow } from "@/types/database";
import { SettlementStatusPill } from "./payroll-screen";
import { RemoveItemButton, SettlementActions } from "./settlement-actions";

/** One line: its name (the load's number links to the load's card for a loads viewer), its route or formula, its amount. */
function LineRow({ l, loadHref, remove }: { l: ShownLine; loadHref: string | null; remove: ReactNode }) {
  const title = lineTitle(l);
  const formula = lineFormula(l);
  return (
    <li className="flex flex-col">
      <span className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">
          {loadHref && l.load_id && l.load_number ? (
            <>
              {title.slice(0, title.length - l.load_number.length)}
              <Link href={loadHref} className="underline-offset-2 hover:underline">
                {l.load_number}
              </Link>
            </>
          ) : (
            title
          )}
        </span>
        <span className="num whitespace-nowrap">{signedCents(l.amount_cents)}</span>
        {remove}
      </span>
      {lineDetail(l) ? <span className="truncate text-secondary text-text2">{lineDetail(l)}</span> : null}
      {formula ? <span className="num text-secondary text-muted">{formula}</span> : null}
    </li>
  );
}

function Lines({ label, lines, render }: { label: string; lines: ShownLine[]; render: (l: ShownLine) => ReactNode }) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col gap-2 p-0">
      {lines.map((l) => render(l))}
    </ul>
  );
}

/**
 * A settlement's card on /payroll (`?id=`): the driver and the week, the
 * lines in three groups (loads, escrow, one-off amounts) with their
 * formulas, the totals, the payment and the controls (payroll edit:
 * `canEdit`). A load's number links to its card only for a loads viewer
 * (`canSeeLoads`): a payroll user without the loads right sees the number,
 * the route and the amounts. `today` is the room's day; `tz` is the
 * reader's display zone, for the sent and void times.
 */
export function SettlementCard({
  s,
  lines,
  loads,
  canEdit,
  canSeeLoads,
  closeHref,
  today,
  tz,
}: {
  s: SettlementListRow;
  lines: ShownLine[];
  loads: PayrollLoadOption[];
  canEdit: boolean;
  canSeeLoads: boolean;
  closeHref: string;
  today: string;
  tz: string;
}) {
  const g = groupLines(lines);
  const draft = isEditable(s.status) && canEdit;
  const loadHref = (l: ShownLine) => (canSeeLoads && l.load_id ? `/loads?tab=all&id=${l.load_id}` : null);
  return (
    <DetailPanel
      key={s.id}
      title={
        <>
          <span className="truncate">{s.settlement_number}</span>
          <SettlementStatusPill status={s.status} />
        </>
      }
      closeHref={closeHref}
      footer={
        <Link href={settlementSheetHref(s.id)} className={buttonClass("secondary")}>
          Print sheet
        </Link>
      }
    >
      <p className="m-0 text-text2">
        <span className="font-semibold text-text">{s.driver_name}</span> · {s.driver_number}
      </p>
      <p className="num m-0 text-secondary text-muted">{weekLabel(s.week_start)}</p>
      <DetailSection title="Loads">
        {g.loads.length === 0 ? <p className="m-0 text-muted">No delivered loads this week.</p> : <Lines label="Load lines" lines={g.loads} render={(l) => <LineRow key={l.id} l={l} loadHref={loadHref(l)} remove={null} />} />}
      </DetailSection>
      {g.escrow.length > 0 ? (
        <DetailSection title="Escrow">
          <Lines label="Escrow lines" lines={g.escrow} render={(l) => <LineRow key={l.id} l={l} loadHref={null} remove={null} />} />
        </DetailSection>
      ) : null}
      <DetailSection title="Amounts">
        {g.items.length === 0 ? (
          <p className="m-0 text-muted">No advances, fines or reimbursements.</p>
        ) : (
          <Lines
            label="Amount lines"
            lines={g.items}
            render={(l) => (
              <LineRow
                key={l.id}
                l={l}
                loadHref={null}
                remove={draft && l.pay_item_id ? <RemoveItemButton key={`${l.id}:${s.updated_at}`} s={s} itemId={l.pay_item_id} label={lineTitle(l)} /> : null}
              />
            )}
          />
        )}
      </DetailSection>
      <DetailSection title="Totals">
        <KeyValues
          rows={[
            { label: "Driver pay", value: <span className="num">{signedCents(s.gross_cents)}</span> },
            { label: "Adjustments", value: <span className="num">{signedCents(s.adjustments_cents)}</span> },
            { label: "Settlement", value: <span className="num font-semibold">{signedCents(s.net_cents)}</span> },
            { label: "Pay terms", value: payMethodLabel(s.pay_method) },
            { label: "Pay day", value: formatDate(s.pay_on) },
            ...(s.paid_on
              ? [{ label: "Paid", value: [formatDate(s.paid_on), s.payment_method ? driverPaymentMethodLabel(s.payment_method) : null, s.payment_reference].filter(Boolean).join(" · ") }]
              : []),
            ...(s.sent_at ? [{ label: "Sent", value: formatDayTime(s.sent_at, tz) }] : []),
            ...(s.voided_at ? [{ label: "Void", value: [formatDayTime(s.voided_at, tz), s.void_note].filter(Boolean).join(" · ") }] : []),
          ]}
        />
      </DetailSection>
      {canEdit && s.status !== "void" ? (
        // On a phone (docs/mobile.md) the controls are a bar stuck to the bottom of the record view, with
        // Print sheet beside them in place of the footer (hidden there); their forms open as sheets.
        <div
          data-settlement-actions=""
          className="max-md:sticky max-md:-bottom-4 max-md:z-10 max-md:-mx-4 max-md:-mb-4 max-md:mt-auto max-md:border-t max-md:border-line max-md:bg-bg max-md:px-4 max-md:pt-2.5 max-md:pb-[max(10px,env(safe-area-inset-bottom))] max-md:[&_h3]:sr-only max-md:[&~*]:hidden"
        >
          <DetailSection title="Next">
            <SettlementActions key={`${s.id}:${s.updated_at}`} s={s} today={today} loads={loads} printHref={settlementSheetHref(s.id)} />
          </DetailSection>
        </div>
      ) : null}
    </DetailPanel>
  );
}
