import type { Metadata } from "next";
import { getAccountingSettings } from "@/lib/accounting/queries";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { AccountingSettingsForm } from "./accounting-settings-form";
import { QboItemNamesForm } from "./qbo-item-names-form";

export const metadata: Metadata = { title: "Accounting · Settings · TMS" };

/** The active room's invoice settings (Phase 5) and QuickBooks item names (0022): room admins see them; admin: edit changes them. */
export default async function AccountingSettingsPage() {
  const s = await requireModule("admin");
  const settings = await getAccountingSettings(s.organization.id);
  const readOnly = !hasModuleAccess(s, "admin", "edit");
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[560px] flex-col gap-8">
        <AccountingSettingsForm settings={settings} readOnly={readOnly} />
        <div className="border-t border-line pt-6">
          <QboItemNamesForm settings={settings} readOnly={readOnly} />
        </div>
      </div>
    </div>
  );
}
