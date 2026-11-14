import type { Metadata } from "next";
import { Suspense } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { ConnectionForm } from "@/components/telematics/connection-form";
import { MatchTable, matchErrorText } from "@/components/telematics/match-table";
import { SyncStatus } from "@/components/telematics/sync-status";
import { TestResult } from "@/components/telematics/test-result";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { getMatchSummary, getTelematicsSettings } from "@/lib/telematics/queries";
import { connectionStatus, connectionVersion, regionOfBaseUrl } from "@/lib/telematics/settings";

export const metadata: Metadata = { title: "Telematics · Settings · TMS" };

/** The live vehicle list (10-second deadline), streamed in its own boundary so the page never waits on the provider. */
async function Trucks({ organizationId, tz, canEdit }: { organizationId: string; tz: string; canEdit: boolean }) {
  const data = await getMatchSummary(organizationId);
  if ("error" in data) return <p className="m-0 text-text2">{matchErrorText(data.error)}</p>;
  return <MatchTable data={data} tz={tz} canEdit={canEdit} />;
}

/**
 * The room's telematics provider: connection, test, status and how the
 * provider's vehicles match the trucks. Room admins see it (admin: view);
 * admin: edit changes it. The saved token never reaches this page, only
 * whether one exists.
 */
export default async function TelematicsPage() {
  const s = await requireModule("admin");
  const canEdit = hasModuleAccess(s, "admin", "edit");
  const org = s.organization.id;
  const { connection, hasToken } = await getTelematicsSettings(org);
  const status = connection ? connectionStatus(connection, new Date(), s.timezone) : { tone: "idle" as const, text: "Not set up" };

  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[760px] flex-col gap-6">
        <DetailSection title="Connection">
          <div className="max-w-[480px]">
            <ConnectionForm
              provider={connection?.provider ?? null}
              region={regionOfBaseUrl(connection?.config?.baseUrl)}
              isEnabled={connection?.is_enabled ?? false}
              version={connectionVersion(connection)}
              hasToken={hasToken}
              canEdit={canEdit}
            />
          </div>
        </DetailSection>
        <DetailSection title="Test">
          <TestResult canEdit={canEdit && connection !== null} />
        </DetailSection>
        <DetailSection title="Status">
          <SyncStatus tone={status.tone} text={status.text} canEdit={canEdit && connection !== null} />
        </DetailSection>
        <DetailSection title="Trucks">
          <Suspense fallback={<p className="m-0 text-text2">Checking the provider&apos;s vehicles…</p>}>
            <Trucks organizationId={org} tz={s.timezone} canEdit={canEdit} />
          </Suspense>
        </DetailSection>
      </div>
    </div>
  );
}
