import type { Metadata } from "next";
import Link from "next/link";
import { FuelUploadForm, OpenFuelUnits } from "@/components/accounting/fuel-import";
import { TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { EXPENSES_PATH } from "@/lib/expenses/model";
import { getExpenseOptions, getOpenFuelLines } from "@/lib/expenses/queries";

export const metadata: Metadata = { title: "Import fuel card · Expenses · TMS" };

/**
 * Accounting › Expenses › Import fuel card (migration 0043): the upload of a
 * Fleet One transaction report (accounting edit) and the lines whose unit
 * matched no truck, with Assign and Dismiss (edit). Guarded at accounting
 * view; every read is bound to the active room.
 */
export default async function FuelImportPage() {
  const session = await requireModule("accounting", "view");
  const organizationId = session.organization.id;
  const canEdit = hasModuleAccess(session, "accounting", "edit");
  const [lines, options] = await Promise.all([getOpenFuelLines(organizationId), canEdit ? getExpenseOptions(organizationId) : Promise.resolve(null)]);
  const trucks = (options?.trucks ?? []).filter((t) => !t.archived);
  return (
    <>
      <TopBar title="Accounting" />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-[18px] py-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-3">
          <Link href={EXPENSES_PATH} className="text-muted hover:text-text">
            Expenses
          </Link>
          <span className="text-muted" aria-hidden="true">
            ›
          </span>
          <span aria-current="page" className="font-semibold text-text">
            Import fuel card
          </span>
        </nav>
        {canEdit ? <FuelUploadForm /> : null}
        <OpenFuelUnits lines={lines} trucks={trucks} canEdit={canEdit} />
      </div>
    </>
  );
}
