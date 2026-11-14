import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { CompanyForm } from "./company-form";

export const metadata: Metadata = { title: "Company · Settings · TMS" };

/** The active room's name and time zone. Room admins see it; admin: edit changes it. */
export default async function CompanyPage() {
  const s = await requireModule("admin");
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[480px] flex-col">
        <CompanyForm name={s.organization.name} timezone={s.organization.timezone} updatedAt={s.organization.updated_at} readOnly={!hasModuleAccess(s, "admin", "edit")} />
      </div>
    </div>
  );
}
