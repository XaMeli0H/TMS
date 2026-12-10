import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import type { ReactNode } from "react";
import { AssignDriverDialog } from "@/components/fleet/assign-driver-dialog";
import { HookSection } from "@/components/fleet/hook-section";
import { HookTrailerDialog } from "@/components/fleet/hook-trailer-dialog";
import { truckCardHooks, type TruckCardHooks } from "@/lib/fleet/card-hooks";
import { listDriverOptions, listTrailerOptions } from "@/lib/fleet/hook-options";
import { listHooks, openHookForTruck, type HookRow } from "@/lib/fleet/hooks";
import { CardSections } from "@/components/masterdata/card-sections";
import { ArchiveControl } from "@/components/masterdata/archive-control";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { RecordFiles } from "@/components/company-files/record-files";
import { FilesSection } from "@/components/files/files-section";
import { ExpiryValue } from "@/components/masterdata/expiry-value";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { StatusLabel } from "@/components/masterdata/status-label";
import { UnitDriverSections } from "@/components/equipment/equipment-section";
import { UnitMaintenance } from "@/components/maintenance/unit-maintenance";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { setTruckArchived } from "@/lib/actions/trucks";
import { formatMiles } from "@/lib/format/distance";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { CARD_KEYS, type CardBlock } from "@/lib/cards/sections";
import { canSeeFiles } from "@/lib/company-files/access";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { createClient } from "@/lib/supabase/server";
import { TRUCK_LIST } from "@/lib/trucks/list";
import { fleetPickOptions, listFleetLayout } from "@/lib/fleet/queries";
import { ownershipText, TRUCK_FIELDS, TRUCK_STATUSES, TRUCKS_TABLE } from "@/lib/trucks/model";
import type { TruckListRow as Truck } from "@/types/database";
import { TruckForm } from "./truck-form";
import { SafetyPapers } from "@/components/safety/compliance-section"; // Safety (Phase 7)
import { TruckExpenses } from "@/components/accounting/truck-expenses"; // Truck expenses (Phase 11)

/** One truck of the active room (RLS permitting), or null: a truck of another room is not found. */
async function loadTruck(id: string, organizationId: string): Promise<Truck | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("trucks").select(TRUCK_LIST.select).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[trucks] load failed:", error.message);
    throw new Error("truck load failed");
  }
  return (data as unknown as Truck | null) ?? null;
}

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);

/** The name of whoever holds the seat of the truck now, from the board view, or null. */
async function seatHolderName(supabase: SupabaseClient, organizationId: string, truckId: string, seat: "primary" | "co"): Promise<string | null> {
  const column = seat === "co" ? "co_driver_name" : "driver_name";
  const { data, error } = await supabase.from("fleet_board").select(column).eq("organization_id", organizationId).eq("id", truckId).maybeSingle();
  if (error) {
    console.error("[trucks] seat holder read failed:", error.message);
    throw new Error("seat holder load failed");
  }
  return ((data as Record<string, string | null> | null)?.[column] ?? null) || null;
}

/** The dialogs of `?hook=trailer` and `?assign=driver|co`; their data is read only when one is open. */
async function hookDialogs(t: Truck, c: DetailCtx, supabase: SupabaseClient, rights: TruckCardHooks, current: HookRow | null): Promise<ReactNode> {
  if (rights.hookDialog) {
    const options = await listTrailerOptions(supabase, c.organizationId);
    return <HookTrailerDialog truckId={t.id} truckUnit={t.unit_number} currentTrailerUnit={current?.trailer_unit ?? null} currentTrailerId={current?.trailer_id ?? null} options={options} closeHref={c.href({ hook: null })} />;
  }
  if (rights.seat) {
    const [drivers, holder] = await Promise.all([listDriverOptions(supabase, c.organizationId), seatHolderName(supabase, c.organizationId, t.id, rights.seat)]);
    return <AssignDriverDialog mode="truck" truckId={t.id} truckUnit={t.unit_number} seat={rights.seat} seatHolderName={holder} drivers={drivers} closeHref={c.href({ assign: null })} />;
  }
  return null;
}

/** The truck's DetailPanel for `?id=`. */
export async function renderTruckDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  // The guard first, before any read (the page's own guard ran, but this renderer must not rely on it).
  const s = await requireModule("trucks", "view");
  const supabase = await createClient();
  const [t, prefs, settings, current, history] = await Promise.all([
    loadTruck(id, c.organizationId),
    loadTablePrefs(CARD_KEYS.truck),
    loadTableSettings(CARD_KEYS.truck),
    openHookForTruck(supabase, c.organizationId, id),
    listHooks(supabase, c.organizationId, { truckId: id }, 10),
  ]);
  if (!t) return null;
  // Assign and Release belong to the drivers module: Release shows with drivers:edit, not this page's canEdit.
  const archived = t.archived_at !== null;
  const rights = truckCardHooks(
    { trucksEdit: hasModuleAccess(s, "trucks", "edit"), trailersView: hasModuleAccess(s, "trailers", "view"), driversEdit: hasModuleAccess(s, "drivers", "edit") },
    archived,
    c.searchParams,
  );
  const dialog = await hookDialogs(t, c, supabase, rights, current);
  const subtitle = [t.year, t.make, t.model].filter(Boolean).join(" ");
  const blocks: CardBlock[] = [
    { key: "details", title: "Details", node: (
        <DetailSection title="Details">
          <KeyValues
            rows={[
              { label: TRUCK_FIELDS.status.label, value: <StatusLabel value={t.status} options={TRUCK_STATUSES} /> },
              { label: TRUCK_FIELDS.vin.label, value: dash(t.vin) },
              { label: "Plate", value: dash([t.plate_number, t.plate_state].filter(Boolean).join(" ")) },
              { label: TRUCK_FIELDS.ownership.label, value: ownershipText(t.ownership, t.ownership_option?.label) },
              { label: TRUCK_FIELDS.vendor.label, value: dash(t.vendor) },
              { label: TRUCK_FIELDS.odometer_mi.label, value: dash(t.odometer_mi === null ? null : `${formatMiles(t.odometer_mi)} mi`) },
              { label: TRUCK_FIELDS.external_vehicle_id.label, value: dash(t.external_vehicle_id) },
              { label: TRUCK_FIELDS.eld_mac_address.label, value: dash(t.eld_mac_address) },
              { label: TRUCK_FIELDS.toll_device_number.label, value: dash(t.toll_device_number) },
            ]}
          />
        </DetailSection>
    ) },
    { key: "compliance", title: "Compliance", node: (
        <DetailSection title="Compliance">
          <KeyValues
            rows={[
              { label: "Annual inspection", value: <ExpiryValue date={t.annual_inspection_expires_on} today={c.today} /> },
              { label: "Registration", value: <ExpiryValue date={t.registration_expires_on} today={c.today} noExpiry={t.registration_no_expiry} /> },
            ]}
          />
        </DetailSection>
    ) },
    { key: "files", title: "Files", node: (
        <FilesSection organizationId={c.organizationId} owner={{ type: "truck", id: t.id }} canEdit={c.canEdit && !archived} tz={c.displayTz} returnTo={c.href({})} />
    ) },
    { key: "company-files", title: "Company files", node: canSeeFiles(s) ? (
        <RecordFiles session={s} link={{ type: "truck", id: t.id }} />
    ) : null },
    // A section behind a right the person lacks has no node: it leaves the card, and Customize shows it as "(empty here)".
    { key: "safety", title: "Safety papers", node: hasModuleAccess(s, "safety", "view") ? (
        <SafetyPapers owner={{ type: "truck", id: t.id, name: t.unit_number }} c={c} archived={archived} />
    ) : null },
    { key: "drivers", title: "Drivers", node: (
        <UnitDriverSections
          organizationId={c.organizationId}
          type="truck"
          unitId={t.id}
          tz={c.tz}
          canRelease={hasModuleAccess(s, "drivers", "edit")}
          canOpenDrivers={hasModuleAccess(s, "drivers", "view")}
          assignHref={
            rights.canAssignSeat
              ? { primary: c.href({ assign: "driver", edit: null, new: null }), co: c.href({ assign: "co", edit: null, new: null }) }
              : undefined
          }
        />
    ) },
    { key: "trailer", title: "Trailer", node: (
        <DetailSection title="Trailer">
          <HookSection
            side="truck"
            current={current}
            history={history}
            canEdit={rights.canHook}
            canOpenTrucks={hasModuleAccess(s, "trucks", "view")}
            canOpenTrailers={hasModuleAccess(s, "trailers", "view")}
            hookHref={c.href({ hook: "trailer", edit: null, new: null })}
            returnTo={c.href({})}
            tz={c.tz}
          />
        </DetailSection>
    ) },
    { key: "maintenance", title: "Maintenance", node: hasModuleAccess(s, "maintenance", "view") ? (
        <UnitMaintenance
          organizationId={c.organizationId}
          type="truck"
          unitId={t.id}
          today={c.today}
          canView={hasModuleAccess(s, "maintenance", "view")}
          canEdit={hasModuleAccess(s, "maintenance", "edit")}
          archived={archived}
        />
    ) : null },
    { key: "expenses", title: "Expenses", node: hasModuleAccess(s, "accounting", "view") ? (
        <TruckExpenses organizationId={c.organizationId} truckId={t.id} today={c.today} canView={hasModuleAccess(s, "accounting", "view")} />
    ) : null },
    { key: "safety-notes", title: "Safety notes", node:
        t.safety_notes ? (
          <DetailSection title={TRUCK_FIELDS.safety_notes.label}>
            <p data-truck-safety-notes className="m-0 whitespace-pre-wrap break-words text-text2">
              {t.safety_notes}
            </p>
          </DetailSection>
        ) : null,
    },
    { key: "notes", title: "Notes", node:
        t.notes ? (
          <DetailSection title="Notes">
            <p className="m-0 whitespace-pre-wrap break-words text-text2">{t.notes}</p>
          </DetailSection>
        ) : null,
    },
    { key: "changes", title: "Changes", node: (
        <AuditFeed organizationId={c.organizationId} entityType={TRUCKS_TABLE.entityType} entityId={t.id} tz={c.displayTz} fields={TRUCK_FIELDS} />
    ) },
  ];
  return (
    <>
    <DetailPanel
      key={t.id}
      title={
        <>
          <span className="truncate" title={`Truck ${t.unit_number}`}>
            Truck {t.unit_number}
          </span>
          {archived ? <Pill tone="neutral">Archived</Pill> : null}
        </>
      }
      closeHref={c.closeHref}
      footer={
        c.canEdit ? (
          <>
            {!archived ? (
              <Link href={c.href({ edit: t.id, new: null })} scroll={false} className={buttonClass("primary")}>
                Edit
              </Link>
            ) : null}
            <ArchiveControl id={t.id} archived={archived} action={setTruckArchived.bind(null, c.organizationId)} entity="truck" name={t.unit_number} table={TRUCKS_TABLE} c={c} />
          </>
        ) : undefined
      }
    >
      {subtitle ? <p className="m-0 text-text2">{subtitle}</p> : null}
      <CardSections cardKey={CARD_KEYS.truck} blocks={blocks} prefs={prefs} collapsed={settings.collapsed} />
    </DetailPanel>
    {dialog}
    </>
  );
}

/** The create/edit dialog; an edit of a truck that is gone or archived renders nothing. */
export async function renderTruckForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const maxYear = Number(c.today.slice(0, 4)) + 1;
  // The ownership picker lists the room's own names (0032) after the presets.
  const [ownership, ownershipLayout] = await Promise.all([fleetPickOptions(c.organizationId, "ownership"), listFleetLayout(c.organizationId, "ownership")]);
  if (mode.kind === "new") return <TruckForm row={null} closeHref={c.closeHref} maxYear={maxYear} ownership={ownership} ownershipLayout={ownershipLayout} />;
  const t = await loadTruck(mode.id, c.organizationId);
  if (!t || t.archived_at !== null) return null;
  return <TruckForm row={t} closeHref={c.closeHref} maxYear={maxYear} ownership={ownership} ownershipLayout={ownershipLayout} />;
}
