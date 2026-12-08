import Link from "next/link";
import type { ReactNode } from "react";
import { CardSections } from "@/components/masterdata/card-sections";
import { ArchiveControl } from "@/components/masterdata/archive-control";
import { RecordFiles } from "@/components/company-files/record-files";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { ExpiryValue } from "@/components/masterdata/expiry-value";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { setDriverArchived } from "@/lib/actions/drivers";
import { listTeamOptions } from "@/lib/drivers/filters";
import { DRIVER_LIST_COLUMNS } from "@/lib/drivers/list";
import { DRIVER_FIELDS, DRIVER_STATUSES, DRIVERS_TABLE, driverName, driverTypeText } from "@/lib/drivers/model";
import { formatDate } from "@/lib/format/datetime";
import { formatUsPhone } from "@/lib/format/us";
import { listMemberOptions } from "@/lib/masterdata/member-options";
import { createClient } from "@/lib/supabase/server";
import type { DriverListRow } from "@/types/database";
import { AssignDialog } from "@/components/equipment/assign-dialog";
import { DriverEquipmentSections } from "@/components/equipment/equipment-section";
import { requireModule } from "@/lib/auth/guards";
import type { SessionContext } from "@/lib/auth/session";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { CARD_KEYS, type CardBlock } from "@/lib/cards/sections";
import { canSeeFiles } from "@/lib/company-files/access";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { listAssignableAssets } from "@/lib/equipment/queries";
import { DriverForm } from "./driver-form";
import { memberReferenceName } from "@/lib/masterdata/references";
import { SafetyPapers } from "@/components/safety/compliance-section"; // Safety (Phase 7)
import { DriverPay } from "@/components/payroll/driver-pay"; // Payroll (Phase 10)

/** One driver of the active room from driver_list (with the team and fleet manager names), or null: another room's driver is not found. */
async function loadDriver(id: string, organizationId: string): Promise<DriverListRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("driver_list").select(DRIVER_LIST_COLUMNS).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[drivers] load failed:", error.code, error.message);
    throw new Error("driver load failed");
  }
  return (data as unknown as DriverListRow | null) ?? null;
}

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);
const day = (v: string | null) => dash(v ? formatDate(v) : null);

/**
 * The panel's sections, in order. Each is its own entry, so a later section
 * (Task 4: the current truck and trailer) is one more entry here.
 */
function driverSections(d: DriverListRow, c: DetailCtx, equipment: EquipmentRights): CardBlock[] {
  const home = [d.home_city, d.home_state].filter(Boolean).join(", ");
  return [
    {
      key: "contact",
      title: "Contact",
      node: (
        <DetailSection title="Contact">
          <KeyValues
            rows={[
              { label: DRIVER_FIELDS.phone.label, value: dash(d.phone ? <a href={`tel:${d.phone}`}>{formatUsPhone(d.phone)}</a> : null) },
              { label: DRIVER_FIELDS.email.label, value: dash(d.email ? <a href={`mailto:${d.email}`}>{d.email}</a> : null) },
              { label: "Home", value: dash(home) },
            ]}
          />
        </DetailSection>
      ),
    },
    {
      key: "license",
      title: "License and medical",
      node: (
        <DetailSection title="License and medical">
          <KeyValues
            rows={[
              { label: "CDL", value: dash([d.cdl_number, d.cdl_state].filter(Boolean).join(" · ")) },
              { label: DRIVER_FIELDS.cdl_expires_on.label, value: <ExpiryValue date={d.cdl_expires_on} today={c.today} /> },
              { label: DRIVER_FIELDS.medical_card_expires_on.label, value: <ExpiryValue date={d.medical_card_expires_on} today={c.today} /> },
            ]}
          />
        </DetailSection>
      ),
    },
    {
      // Safety (Phase 7): the driver's Safety papers and their dialog.
      // A section behind a right the person lacks has no node: it leaves the card, and Customize shows it as "(empty here)".
      key: "safety-papers",
      title: "Safety papers",
      node: hasModuleAccess(equipment.session, "safety", "view") ? (
        <SafetyPapers owner={{ type: "driver", id: d.id, name: driverName(d) }} c={c} archived={d.archived_at !== null} />
      ) : null,
    },
    {
      // 0048: files of the Files section linked to the driver. Without a folder right it leaves the card (shown as "(empty here)" in Customize).
      key: "company-files",
      title: "Company files",
      node: canSeeFiles(equipment.session) ? <RecordFiles session={equipment.session} link={{ type: "driver", id: d.id }} /> : null,
    },
    {
      key: "employment",
      title: "Employment",
      node: (
        <DetailSection title="Employment">
          <KeyValues
            rows={[
              { label: DRIVER_FIELDS.status.label, value: <StatusLabel value={d.status} options={DRIVER_STATUSES} /> },
              { label: DRIVER_FIELDS.driver_type.label, value: driverTypeText(d.driver_type) },
              { label: DRIVER_FIELDS.team_id.label, value: dash(d.team_id ? <Link href={`/drivers/teams?id=${d.team_id}`}>{d.team_name ?? "Team"}</Link> : null) },
              { label: DRIVER_FIELDS.fleet_manager_member_id.label, value: dash(memberReferenceName(d.fleet_manager_member_id, d.fleet_manager_name)) },
              { label: DRIVER_FIELDS.hired_on.label, value: day(d.hired_on) },
              ...(d.terminated_on ? [{ label: DRIVER_FIELDS.terminated_on.label, value: day(d.terminated_on) }] : []),
              { label: DRIVER_FIELDS.external_driver_id.label, value: dash(d.external_driver_id) },
            ]}
          />
        </DetailSection>
      ),
    },
    {
      // Payroll (Phase 10): the driver's pay terms, waiting amounts, escrow balance and latest settlements, and their dialogs.
      key: "pay",
      title: "Pay",
      node: hasModuleAccess(equipment.session, "payroll", "view") ? (
        <DriverPay driver={{ id: d.id, name: driverName(d) }} c={c} archived={d.archived_at !== null} />
      ) : null,
    },
    {
      // Task 4: the current truck and trailer, and the closed assignments.
      key: "equipment",
      title: "Equipment",
      node: (
        <DriverEquipmentSections
          organizationId={c.organizationId}
          driverId={d.id}
          tz={c.tz}
          canRelease={equipment.canRelease}
          assignTruckHref={equipment.canAssignTruck ? c.href({ assign: "truck", edit: null, new: null }) : null}
          canOpenTrailers={hasModuleAccess(equipment.session, "trailers", "view")}
          canOpenTrucks={hasModuleAccess(equipment.session, "trucks", "view")}
        />
      ),
    },
    {
      key: "notes",
      title: "Notes",
      node: d.notes ? (
        <DetailSection title="Notes">
          <p className="m-0 whitespace-pre-wrap break-words text-text2">{d.notes}</p>
        </DetailSection>
      ) : null,
    },
    {
      key: "changes",
      title: "Changes",
      node: <AuditFeed organizationId={c.organizationId} entityType={DRIVERS_TABLE.entityType} entityId={d.id} tz={c.displayTz} fields={DRIVER_FIELDS} />,
    },
  ];
}

/** Who may assign and release here: drivers:edit (not the page's canEdit alone), plus view of the unit's module to pick it; never for a terminated or archived driver. */
interface EquipmentRights {
  session: SessionContext;
  canRelease: boolean;
  canAssignTruck: boolean;
}

async function equipmentRights(d: DriverListRow): Promise<EquipmentRights> {
  const s = await requireModule("drivers", "view");
  const edit = hasModuleAccess(s, "drivers", "edit");
  const active = d.archived_at === null && d.status !== "terminated";
  return {
    session: s,
    canRelease: edit,
    canAssignTruck: edit && active && hasModuleAccess(s, "trucks", "view"),
  };
}

/** The assign dialog of `?assign=truck`, or null for anything else or when the user may not assign a truck to this driver. */
async function assignDialog(d: DriverListRow, c: DetailCtx, equipment: EquipmentRights): Promise<ReactNode> {
  const raw = c.searchParams.assign;
  const type = Array.isArray(raw) ? raw[0] : raw;
  if (type !== "truck" || !equipment.canAssignTruck) return null;
  const options = (await listAssignableAssets(c.organizationId)).filter((o) => o.id !== d.truck_id);
  return <AssignDialog key={type} driverId={d.id} driverName={driverName(d)} options={options} closeHref={c.href({ assign: null })} />;
}

/** The driver's DetailPanel for `?id=`: Contact, License and medical, Employment, Equipment, Equipment history, Notes, Changes. */
export async function renderDriverDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const [d, prefs, settings] = await Promise.all([loadDriver(id, c.organizationId), loadTablePrefs(CARD_KEYS.driver), loadTableSettings(CARD_KEYS.driver)]);
  if (!d) return null;
  const archived = d.archived_at !== null;
  const equipment = await equipmentRights(d);
  const dialog = await assignDialog(d, c, equipment);
  return (
    <>
      <DetailPanel
        key={d.id}
        title={
          <>
            <span className="truncate">{driverName(d)}</span>
            {archived ? <Pill tone="neutral">Archived</Pill> : null}
          </>
        }
        closeHref={c.closeHref}
        footer={
          c.canEdit ? (
            <>
              {!archived ? (
                <Link href={c.href({ edit: d.id, new: null })} scroll={false} className={buttonClass("primary")}>
                  Edit
                </Link>
              ) : null}
              <ArchiveControl id={d.id} archived={archived} action={setDriverArchived.bind(null, c.organizationId)} entity="driver" name={driverName(d)} table={DRIVERS_TABLE} c={c} />
            </>
          ) : undefined
        }
      >
        <p className="m-0 text-text2">{[d.driver_number, driverTypeText(d.driver_type)].join(" · ")}</p>
        <CardSections cardKey={CARD_KEYS.driver} blocks={driverSections(d, c, equipment)} prefs={prefs} collapsed={settings.collapsed} />
      </DetailPanel>
      {dialog}
    </>
  );
}

/** The create/edit dialog with the room's live teams and active members; an edit of a driver that is gone or archived renders nothing. */
export async function renderDriverForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const [row, teams, members] = await Promise.all([
    mode.kind === "edit" ? loadDriver(mode.id, c.organizationId) : Promise.resolve(null),
    listTeamOptions(c.organizationId),
    listMemberOptions(c.organizationId),
  ]);
  if (mode.kind === "edit" && (!row || row.archived_at !== null)) return null;
  return <DriverForm row={row} closeHref={c.closeHref} teams={teams} members={members} />;
}
