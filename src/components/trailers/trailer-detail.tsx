import Link from "next/link";
import type { ReactNode } from "react";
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
import { setTrailerArchived } from "@/lib/actions/trailers";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { CARD_KEYS, type CardBlock } from "@/lib/cards/sections";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { createClient } from "@/lib/supabase/server";
import { TRAILER_LIST } from "@/lib/trailers/list";
import { equipmentTypeText, homeYardText, TRAILER_FIELDS, TRAILER_STATUSES, TRAILERS_TABLE } from "@/lib/trailers/model";
import { roomFleetPickOptions } from "@/lib/fleet/queries";
import { ownershipText } from "@/lib/trucks/model";
import type { TrailerListRow as Trailer } from "@/types/database";
import { TrailerForm } from "./trailer-form";
import { SafetyPapers } from "@/components/safety/compliance-section"; // Safety (Phase 7)

/** One trailer of the active room (RLS permitting), or null: a trailer of another room is not found. */
async function loadTrailer(id: string, organizationId: string): Promise<Trailer | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("trailers").select(TRAILER_LIST.select).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[trailers] load failed:", error.message);
    throw new Error("trailer load failed");
  }
  return (data as unknown as Trailer | null) ?? null;
}

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);

/** The trailer's DetailPanel for `?id=`. Sections as the truck panel: Details, Compliance, Notes, Changes. */
export async function renderTrailerDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const [t, prefs, settings] = await Promise.all([loadTrailer(id, c.organizationId), loadTablePrefs(CARD_KEYS.trailer), loadTableSettings(CARD_KEYS.trailer)]);
  if (!t) return null;
  // Assign and Release belong to the drivers module: Release shows with drivers:edit, not this page's canEdit.
  const s = await requireModule("trailers", "view");
  const archived = t.archived_at !== null;
  const subtitle = [t.length_ft === null ? null : `${t.length_ft} ft`, equipmentTypeText(t.equipment_type, t.equipment_type_option?.label), [t.year, t.make].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(" · ");
  const blocks: CardBlock[] = [
    { key: "details", title: "Details", node: (
        <DetailSection title="Details">
          <KeyValues
            rows={[
              { label: TRAILER_FIELDS.status.label, value: <StatusLabel value={t.status} options={TRAILER_STATUSES} /> },
              { label: TRAILER_FIELDS.equipment_type.label, value: equipmentTypeText(t.equipment_type, t.equipment_type_option?.label) },
              { label: TRAILER_FIELDS.length_ft.label, value: dash(t.length_ft === null ? null : `${t.length_ft} ft`) },
              { label: TRAILER_FIELDS.vin.label, value: dash(t.vin) },
              { label: "Plate", value: dash([t.plate_number, t.plate_state].filter(Boolean).join(" ")) },
              { label: TRAILER_FIELDS.ownership.label, value: ownershipText(t.ownership, t.ownership_option?.label) },
              { label: TRAILER_FIELDS.vendor.label, value: dash(t.vendor) },
              ...(hasModuleAccess(s, "places", "view") ? [{ label: TRAILER_FIELDS.home_place_id.label, value: dash(t.home_place ? homeYardText(t.home_place) : null) }] : []),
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
        <FilesSection organizationId={c.organizationId} owner={{ type: "trailer", id: t.id }} canEdit={c.canEdit && !archived} tz={c.displayTz} returnTo={c.href({})} />
    ) },
    { key: "company-files", title: "Company files", node: (
        <RecordFiles session={s} link={{ type: "trailer", id: t.id }} />
    ) },
    { key: "safety", title: "Safety papers", node: (
        <SafetyPapers owner={{ type: "trailer", id: t.id, name: t.unit_number }} c={c} archived={archived} />
    ) },
    { key: "drivers", title: "Drivers", node: (
        <UnitDriverSections
          organizationId={c.organizationId}
          type="trailer"
          unitId={t.id}
          tz={c.tz}
          canRelease={hasModuleAccess(s, "drivers", "edit")}
          canOpenDrivers={hasModuleAccess(s, "drivers", "view")}
        />
    ) },
    { key: "maintenance", title: "Maintenance", node: (
        <UnitMaintenance
          organizationId={c.organizationId}
          type="trailer"
          unitId={t.id}
          today={c.today}
          canView={hasModuleAccess(s, "maintenance", "view")}
          canEdit={hasModuleAccess(s, "maintenance", "edit")}
          archived={archived}
        />
    ) },
    { key: "notes", title: "Notes", node:
        t.notes ? (
          <DetailSection title="Notes">
            <p className="m-0 whitespace-pre-wrap break-words text-text2">{t.notes}</p>
          </DetailSection>
        ) : null,
    },
    { key: "changes", title: "Changes", node: (
        <AuditFeed organizationId={c.organizationId} entityType={TRAILERS_TABLE.entityType} entityId={t.id} tz={c.displayTz} fields={TRAILER_FIELDS} />
    ) },
  ];
  return (
    <DetailPanel
      key={t.id}
      title={
        <>
          <span className="truncate" title={`Trailer ${t.unit_number}`}>
            Trailer {t.unit_number}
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
            <ArchiveControl id={t.id} archived={archived} action={setTrailerArchived.bind(null, c.organizationId)} entity="trailer" name={t.unit_number} table={TRAILERS_TABLE} c={c} />
          </>
        ) : undefined
      }
    >
      {subtitle ? <p className="m-0 text-text2">{subtitle}</p> : null}
      <CardSections cardKey={CARD_KEYS.trailer} blocks={blocks} prefs={prefs} collapsed={settings.collapsed} />
    </DetailPanel>
  );
}

/** The create/edit dialog; an edit of a trailer that is gone or archived renders nothing. */
export async function renderTrailerForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const maxYear = Number(c.today.slice(0, 4)) + 1;
  // The type and ownership pickers list the room's own names (0032) after the presets.
  const own = await roomFleetPickOptions(c.organizationId);
  if (mode.kind === "new") return <TrailerForm row={null} closeHref={c.closeHref} maxYear={maxYear} own={own} />;
  const t = await loadTrailer(mode.id, c.organizationId);
  if (!t || t.archived_at !== null) return null;
  return <TrailerForm row={t} closeHref={c.closeHref} maxYear={maxYear} own={own} />;
}
