import type { Metadata } from "next";
import { Suspense } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { ConnectionDraft } from "@/components/telematics/connection-draft";
import { ConnectionForm } from "@/components/telematics/connection-form";
import { AddedTrucksNotice } from "@/components/telematics/fleet-import";
import { SyncStatus } from "@/components/telematics/sync-status";
import { TestResult } from "@/components/telematics/test-result";
import { TrailersBoundary } from "@/components/telematics/trailers-boundary";
import { TrailersSection } from "@/components/telematics/trailers-section";
import { TrucksBoundary } from "@/components/telematics/trucks-boundary";
import { TrucksSection } from "@/components/telematics/trucks-section";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { getTelematicsSettings } from "@/lib/telematics/queries";
import { autoImportStatus, connectionStatus, connectionVersion, regionOfBaseUrl } from "@/lib/telematics/settings";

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
  // Trucks are written under RLS (trucks: edit), so adding them from the provider needs both.
  const canAddTrucks = canEdit && hasModuleAccess(s, "trucks", "edit");
  const org = s.organization.id;
  const { connection, hasToken } = await getTelematicsSettings(org);
  const now = new Date();
  const status = connection ? connectionStatus(connection, now, s.displayTimezone) : { tone: "idle" as const, text: "Not set up" };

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
                autoImport={connection?.auto_import ?? false}
                videoLibraryUrl={connection?.video_library_url ?? null}
                autoImportStatus={connection ? autoImportStatus(connection, now, s.displayTimezone) : null}
                version={connectionVersion(org, connection)}
                hasToken={hasToken}
                canEdit={canEdit}
              />
            </div>
          </DetailSection>
          <DetailSection title="Test">
            <TestResult canEdit={canEdit} hasConnection={connection !== null} tz={s.displayTimezone} />
          </DetailSection>
          <DetailSection title="Status">
            <SyncStatus tone={status.tone} text={status.text} canEdit={canEdit && connection !== null} />
          </DetailSection>
          <DetailSection title="Trucks">
            {/* Keyed by the connection's version: a save or a sync re-renders the page under a new key, giving a failed section a fresh try. */}
            <AddedTrucksNotice>
              <TrucksBoundary key={connection?.updated_at ?? "none"}>
                <Suspense fallback={<p className="m-0 text-text2">Checking the provider&apos;s vehicles…</p>}>
                  <TrucksSection organizationId={org} tz={s.displayTimezone} canEdit={canEdit} enabled={connection?.is_enabled ?? false} canAddTrucks={canAddTrucks} />
                </Suspense>
              </TrucksBoundary>
            </AddedTrucksNotice>
          </DetailSection>
          <DetailSection title="Trailers">
            {/* Its own boundary and Suspense: a slow or failed trailer read never holds back or replaces the trucks block. */}
            <TrailersBoundary key={`trailers-${connection?.updated_at ?? "none"}`}>
              <Suspense fallback={<p className="m-0 text-text2">Checking the provider&apos;s trailers…</p>}>
                <TrailersSection organizationId={org} tz={s.displayTimezone} canEdit={canEdit} enabled={connection?.is_enabled ?? false} />
              </Suspense>
            </TrailersBoundary>
          </DetailSection>
        </div>
      </ConnectionDraft>
    </div>
  );
}
