import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { buttonClass } from "@/components/ui/button";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { formatDate } from "@/lib/format/datetime";
import { formatCents, formatRateMills } from "@/lib/format/money";
import { isDeductionKind, payItemKindLabel, payMethodLabel, settlementStatusLabel } from "@/lib/payroll/model";
import { getDriverPay, getPayrollLoadOptions } from "@/lib/payroll/queries";
import { PAYROLL_PATH } from "@/lib/payroll/screen";
import type { DriverPayTerms } from "@/types/database";
import { ArchiveItemButton } from "./archive-item-button";
import { PayItemForm } from "./pay-item-form";
import { PayTermsForm } from "./pay-terms-form";

/** The driver of a card's Pay section. */
export type PayDriver = { id: string; name: string };

type Ctx = {
  organizationId: string;
  today: string;
  searchParams: Record<string, string | string[] | undefined>;
  /** withParams of the card's page: href({ pay: "terms" }) opens the dialog over the card. */
  href: (patch: Record<string, string | null>) => string;
};

/** What the signed-in person may do with pay in this room: see it (payroll view), change it (payroll edit). */
async function payRights(): Promise<{ view: boolean; edit: boolean }> {
  const s = await getSessionContext();
  return { view: !!s && hasModuleAccess(s, "payroll", "view"), edit: !!s && hasModuleAccess(s, "payroll", "edit") };
}

/** "$0.62/mi loaded · $0.30/mi empty", "27.5% of linehaul and fuel surcharge". */
export function termsSummary(t: DriverPayTerms): string {
  const parts: string[] = [];
  if (t.pay_method === "per_mile") parts.push(`${formatRateMills(t.loaded_rate_mills ?? 0)}/mi loaded`);
  else parts.push(`${Number(t.pay_percent ?? 0)}% of linehaul${t.percent_includes_fuel ? " and fuel surcharge" : ""}`);
  parts.push(t.empty_rate_mills === null ? "empty miles unpaid" : `${formatRateMills(t.empty_rate_mills)}/mi empty`);
  return parts.join(" · ");
}

/**
 * The Pay section of a driver's card (Phase 10), for payroll view: the pay
 * terms, the amounts waiting for a settlement, the escrow balance and the
 * latest settlements; Add or Edit terms, Add amount and Remove for payroll
 * edit. Nothing at all without payroll view.
 */
async function PaySection({ driver, c, archived }: { driver: PayDriver; c: Ctx; archived: boolean }): Promise<ReactNode> {
  const rights = await payRights();
  if (!rights.view) return null;
  const pay = await getDriverPay(c.organizationId, driver.id);
  const t = pay.terms;
  const canEdit = rights.edit;
  return (
    <DetailSection title="Pay">
      <div className="flex flex-col gap-2">
        {t ? (
          <KeyValues
            rows={[
              { label: "Method", value: payMethodLabel(t.pay_method) },
              { label: "Rates", value: termsSummary(t) },
              { label: "Detention share", value: `${Number(t.detention_share_pct)}%` },
              {
                label: "Escrow",
                value:
                  t.escrow_weekly_cents > 0
                    ? `${formatCents(t.escrow_weekly_cents)} a week${t.escrow_target_cents !== null ? ` up to ${formatCents(t.escrow_target_cents)}` : ""}`
                    : "None",
              },
              { label: "Escrow balance", value: <span className="num">{formatCents(pay.escrowBalance)}</span> },
            ]}
          />
        ) : (
          <p className="m-0 text-muted">No pay terms. Settlements are not built without them.</p>
        )}
        {pay.pending.length > 0 ? (
          <ul aria-label="Waiting amounts" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {pay.pending.map((i) => (
              <li key={i.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-text2" title={i.note ?? undefined}>
                  {[payItemKindLabel(i.kind), formatDate(i.item_on), i.load_number].filter(Boolean).join(" · ")}
                </span>
                <span className="num whitespace-nowrap">{formatCents(isDeductionKind(i.kind) ? -i.amount_cents : i.amount_cents)}</span>
                {canEdit ? <ArchiveItemButton id={i.id} updatedAt={i.updated_at} label={payItemKindLabel(i.kind)} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {pay.recent.length > 0 ? (
          <ul aria-label="Settlements" className="m-0 flex list-none flex-col gap-1 p-0">
            {pay.recent.map((s) => (
              <li key={s.id} className="num flex items-center gap-2">
                <Link href={`${PAYROLL_PATH}?week=${s.week_start}&id=${s.id}`} className="font-semibold underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">
                  {s.settlement_number}
                </Link>
                <span className="text-muted">{formatDate(s.pay_on)}</span>
                <span className="ml-auto">{formatCents(s.net_cents)}</span>
                <span className="text-text2">{settlementStatusLabel(s.status)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit && !archived ? (
          <div className="flex flex-wrap gap-1.5">
            <Link href={c.href({ pay: "terms", edit: null, new: null })} scroll={false} className={buttonClass("secondary", "sm")}>
              {t ? "Edit pay terms" : "Add pay terms"}
            </Link>
            <Link href={c.href({ pay: "item", edit: null, new: null })} scroll={false} className={buttonClass("secondary", "sm")}>
              Add amount
            </Link>
          </div>
        ) : null}
      </div>
    </DetailSection>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The dialogs of `?pay=terms` and `?pay=item` over the card, for payroll edit only. */
async function PayDialog({ driver, c, archived }: { driver: PayDriver; c: Ctx; archived: boolean }): Promise<ReactNode> {
  const v = first(c.searchParams.pay);
  if (v !== "terms" && v !== "item") return null;
  const rights = await payRights();
  if (!rights.edit || archived) return null;
  const closeHref = c.href({ pay: null });
  if (v === "terms") {
    const { terms } = await getDriverPay(c.organizationId, driver.id);
    return <PayTermsForm key={terms?.updated_at ?? "new"} driver={driver} terms={terms} closeHref={closeHref} />;
  }
  const loads = await getPayrollLoadOptions(c.organizationId, driver.id);
  return <PayItemForm driver={driver} loads={loads} today={c.today} closeHref={closeHref} />;
}

/** A driver card's Pay (Phase 10): the section and its dialogs, as one block of the card. */
export function DriverPay({ driver, c, archived }: { driver: PayDriver; c: Ctx; archived: boolean }) {
  return (
    <>
      <PaySection driver={driver} c={c} archived={archived} />
      <PayDialog driver={driver} c={c} archived={archived} />
    </>
  );
}
