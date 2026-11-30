import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FilesSection } from "@/components/files/files-section";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { requireSession } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { CompanyForm } from "./company-form";

export const metadata: Metadata = { title: "Company · Settings · TMS" };

/**
 * The active room's name, time zone and files. Every member of the room reads
 * it (company files are for the whole room); admin: edit changes the name and
 * zone and adds or removes files. Under the files, the room's change history:
 * who added or removed a company paper (by its kind) and who changed the
 * name or zone. It is read only with the admin right (audit_entity_feed
 * answers room admins alone, and the section is left out when it answers
 * nothing).
 * Without a room there is nothing to show: Profile, which needs none.
 */
export default async function CompanyPage() {
  const s = await requireSession();
  if (!s.organization) redirect("/settings/profile");
  const canEdit = hasModuleAccess(s, "admin", "edit");
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[480px] flex-col gap-4">
        <CompanyForm name={s.organization.name} timezone={s.organization.timezone} updatedAt={s.organization.updated_at} readOnly={!canEdit} />
        <FilesSection organizationId={s.organization.id} owner={{ type: "company", id: s.organization.id }} canEdit={canEdit} tz={s.displayTimezone} returnTo="/settings/company" />
        {hasModuleAccess(s, "admin") ? <AuditFeed organizationId={s.organization.id} entityType="organization" entityId={s.organization.id} tz={s.displayTimezone} /> : null}
      </div>
    </div>
  );
}
