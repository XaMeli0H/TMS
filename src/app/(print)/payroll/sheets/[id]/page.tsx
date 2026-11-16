import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { SettlementSheet, SheetFrame } from "@/components/payroll/settlement-sheet";
import { requireModule } from "@/lib/auth/guards";
import { getSettlement, getSettlementLines } from "@/lib/payroll/queries";
import { PAYROLL_PATH } from "@/lib/payroll/screen";

/** One read per request for the page and its title (React's per-request cache). */
const settlementOf = cache((organizationId: string, id: string) => getSettlement(organizationId, id));

/** The title is the file name the browser proposes for Save as PDF: the settlement number. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const session = await requireModule("payroll", "view");
  const found = await settlementOf(session.organization.id, (await params).id);
  return { title: found ? `${found.settlement_number} ${found.driver_name} · ${session.organization.name}` : "Settlement · TMS" };
}

/**
 * The printable settlement sheet (Phase 10), as the invoice print page:
 * outside the app shell, for the browser's print and Save as PDF. Guarded at
 * payroll view; an id that is not a settlement of the active room is a 404.
 * Every read is bound to the session's room.
 */
export default async function SettlementSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireModule("payroll", "view");
  const { id } = await params;
  const organizationId = session.organization.id;
  const s = await settlementOf(organizationId, id);
  if (!s) notFound();
  const lines = await getSettlementLines(organizationId, s.id);
  return (
    <SheetFrame backHref={`${PAYROLL_PATH}?week=${s.week_start}&id=${s.id}`}>
      <SettlementSheet s={s} lines={lines} carrier={session.organization.name} />
    </SheetFrame>
  );
}
