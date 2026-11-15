import Link from "next/link";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { buttonClass } from "@/components/ui/button";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import { unitKey } from "@/lib/maintenance/form";
import { UNIT_COST_MONTHS } from "@/lib/maintenance/model";
import { getUnitRepairs } from "@/lib/maintenance/queries";
import { MAINTENANCE_PATH, reportProblemHref } from "@/lib/maintenance/screen";
import type { AssetType, RepairOrderListRow } from "@/types/database";
import { RepairStatusPill } from "./repair-card";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function RepairLine({ r, done }: { r: RepairOrderListRow; done: boolean }) {
  return (
    <li className="flex flex-col">
      <span className="flex items-center gap-2">
        <Link href={`${MAINTENANCE_PATH}?tab=all&id=${r.id}`} className="font-semibold underline-offset-2 hover:underline">
          {r.ro_number}
        </Link>
        {done ? <span className="num text-muted">{r.completed_on ? formatDate(r.completed_on) : null}{r.total_cents !== null ? ` · ${formatCents(r.total_cents)}` : ""}</span> : <RepairStatusPill status={r.status} />}
      </span>
      <span className="truncate text-text2" title={r.problem}>
        {r.problem}
      </span>
    </li>
  );
}

/**
 * The Maintenance section of a truck's or trailer's card (Phase 8), for
 * people with maintenance view (`canView`): its open repair orders, the
 * latest completed ones and what completed work cost over the last 12
 * months; Report a problem for maintenance edit (`canEdit`). Nothing for
 * anyone else. `today` is todayIn of the room.
 */
export async function UnitMaintenance({
  organizationId,
  type,
  unitId,
  today,
  canView,
  canEdit,
  archived,
}: {
  organizationId: string;
  type: AssetType;
  unitId: string;
  today: string;
  canView: boolean;
  canEdit: boolean;
  archived: boolean;
}) {
  if (!canView) return null;
  const { open, recent, year } = await getUnitRepairs(organizationId, type, unitId, today);
  return (
    <DetailSection title="Maintenance">
      <div className="flex flex-col gap-2">
        {open.length === 0 ? <p className="m-0 text-muted">No open repairs.</p> : (
          <ul aria-label="Open repairs" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {open.map((r) => (
              <RepairLine key={r.id} r={r} done={false} />
            ))}
          </ul>
        )}
        {recent.length > 0 ? (
          <ul aria-label="Completed repairs" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {recent.map((r) => (
              <RepairLine key={r.id} r={r} done />
            ))}
          </ul>
        ) : null}
        <p className="num m-0 text-text2">
          Last {UNIT_COST_MONTHS} months: {formatCents(year.total_cents)} · {plural(year.count, "repair", "repairs")}
        </p>
        {canEdit && !archived ? (
          <Link href={reportProblemHref(unitKey(type, unitId))} className={buttonClass("secondary", "sm")}>
            Report a problem
          </Link>
        ) : null}
      </div>
    </DetailSection>
  );
}
