import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { formatDate, formatDayTime } from "@/lib/format/datetime";
import { driverPaymentMethodLabel, payMethodLabel } from "@/lib/payroll/model";
import { settlementSheetHref } from "@/lib/payroll/screen";
import { groupLines, lineFormula, lineTitle, signedCents } from "@/lib/payroll/sheet";
import { isEditable } from "@/lib/payroll/status-machine";
import { weekLabel } from "@/lib/payroll/week";
import type { PayrollLoadOption, SettlementLine, SettlementListRow } from "@/types/database";
import { SettlementStatusPill } from "./payroll-screen";
import { RemoveItemButton, SettlementActions } from "./settlement-actions";

/** One line: its name (the load's number links to the load's card for a loads viewer), its route or formula, its amount. */
function LineRow({ l, loadHref, remove }: { l: SettlementLine; loadHref: string | null; remove: ReactNode }) {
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
      {l.route ? <span className="truncate text-secondary text-text2">{[l.route, l.delivered_on ? formatDate(l.delivered_on) : null].filter(Boolean).join(" · ")}</span> : null}
      {formula ? <span className="num text-secondary text-muted">{formula}</span> : null}
    </li>
  );
}

function Lines({ label, lines, render }: { label: string; lines: SettlementLine[]; render: (l: SettlementLine) => ReactNode }) {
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
  lines: SettlementLine[];
  loads: PayrollLoadOption[];
  canEdit: boolean;
  canSeeLoads: boolean;
  closeHref: string;
  today: string;
  tz: string;
}) {
  const g = groupLines(lines);
  const draft = isEditable(s.status) && canEdit;
  const loadHref = (l: SettlementLine) => (canSeeLoads && l.load_id ? `/loads?tab=all&id=${l.load_id}` : null);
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
        <DetailSection title="Next">
          <SettlementActions key={`${s.id}:${s.updated_at}`} s={s} today={today} loads={loads} />
        </DetailSection>
      ) : null}
    </DetailPanel>
  );
}
