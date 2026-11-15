import type { Metadata } from "next";
import { Suspense } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { ConnectionDraft } from "@/components/telematics/connection-draft";
import { ConnectionForm } from "@/components/telematics/connection-form";
import { SyncStatus } from "@/components/telematics/sync-status";
import { TestResult } from "@/components/telematics/test-result";
import { TrucksBoundary } from "@/components/telematics/trucks-boundary";
import { TrucksSection } from "@/components/telematics/trucks-section";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { getTelematicsSettings } from "@/lib/telematics/queries";
import { connectionStatus, connectionVersion, regionOfBaseUrl } from "@/lib/telematics/settings";

export const metadata: Metadata = { title: "Telematics · Settings · TMS" };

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
      {/* The form's unsaved changes reach the Test section ("Save changes first."). */}
      <ConnectionDraft>
        <div className="flex max-w-[760px] flex-col gap-6">
          <DetailSection title="Connection">
            <div className="max-w-[480px]">
              <ConnectionForm
                provider={connection?.provider ?? null}
                region={regionOfBaseUrl(connection?.config?.baseUrl)}
                isEnabled={connection?.is_enabled ?? false}
                version={connectionVersion(org, connection)}
                hasToken={hasToken}
                canEdit={canEdit}
              />
            </div>
          </DetailSection>
          <DetailSection title="Test">
            <TestResult canEdit={canEdit} hasConnection={connection !== null} tz={s.timezone} />
          </DetailSection>
          <DetailSection title="Status">
            <SyncStatus tone={status.tone} text={status.text} canEdit={canEdit && connection !== null} />
          </DetailSection>
          <DetailSection title="Trucks">
            {/* Keyed by the connection's version: a save or a sync re-renders the page under a new key, giving a failed section a fresh try. */}
            <TrucksBoundary key={connection?.updated_at ?? "none"}>
              <Suspense fallback={<p className="m-0 text-text2">Checking the provider&apos;s vehicles…</p>}>
                <TrucksSection organizationId={org} tz={s.timezone} canEdit={canEdit} enabled={connection?.is_enabled ?? false} />
              </Suspense>
            </TrucksBoundary>
          </DetailSection>
        </div>
      </ConnectionDraft>
    </div>
  );
}
