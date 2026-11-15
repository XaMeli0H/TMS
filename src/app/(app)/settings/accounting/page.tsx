import type { Metadata } from "next";
import { getAccountingSettings } from "@/lib/accounting/queries";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { AccountingSettingsForm } from "./accounting-settings-form";

export const metadata: Metadata = { title: "Accounting · Settings · TMS" };

/** The active room's invoice settings (Phase 5): room admins see them; admin: edit changes them. */
export default async function AccountingSettingsPage() {
  const s = await requireModule("admin");
  const settings = await getAccountingSettings(s.organization.id);
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[560px] flex-col">
        <AccountingSettingsForm settings={settings} readOnly={!hasModuleAccess(s, "admin", "edit")} />
      </div>
    </div>
  );
}
