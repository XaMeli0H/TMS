import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { buttonClass } from "@/components/ui/button";
import { assetTypeLabel, periodLabel } from "@/lib/equipment/assignments";
import { listAssignments, type AssignmentView } from "@/lib/equipment/queries";
import { formatDate } from "@/lib/format/datetime";
import type { AssetType } from "@/types/database";
import { AssignmentHistory } from "./assignment-history";
import { ReleaseButton } from "./release-button";

// The assignment sections of the detail panels (server components). Assign
// and Release appear only with drivers:edit, decided by the caller from the
// session (not the page's canEdit: on /trucks that is trucks:edit).

const HISTORY = 20;
const dash = <span className="text-muted">—</span>;

/** The newest rows (one more than shown, to know there are older ones), split into open and closed. */
async function load(organizationId: string, by: Parameters<typeof listAssignments>[1]) {
  const rows = await listAssignments(organizationId, by, HISTORY + 1);
  const shown = rows.slice(0, HISTORY);
  return { open: shown.filter((r) => r.ended_at === null), closed: shown.filter((r) => r.ended_at !== null), more: rows.length > HISTORY };
}

/** One current assignment; `full` is the value's whole text, the tooltip when it is cut (FL-17). */
function Line({ label, value, full, since, actions }: { label: string; value: ReactNode; full?: string | null; since: string | null; actions: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className="w-14 flex-none text-text2">{label}</span>
      <span className="min-w-0 flex-1">
        <span className="font-semibold" title={full ?? undefined}>
          {value}
        </span>
        {since ? <span className="ml-1.5 whitespace-nowrap text-secondary text-muted">since {since}</span> : null}
      </span>
      {actions ? <span className="flex flex-none items-center gap-1.5">{actions}</span> : null}
    </li>
  );
}

/**
 * The driver panel's "Equipment" (current truck and trailer with Assign or
 * Change and Release) and "Equipment history". `assignHref(type)` opens the
 * assign dialog; null for a type the user may not assign (no drivers:edit, no
 * view of that unit's module, or an inactive driver).
 */
export async function DriverEquipmentSections({
  organizationId,
  driverId,
  tz,
  canRelease,
  assignHref,
}: {
  organizationId: string;
  driverId: string;
  tz: string;
  canRelease: boolean;
  assignHref: (type: AssetType) => string | null;
}): Promise<ReactNode> {
  const { open, closed, more } = await load(organizationId, { driverId });
  const current = (type: AssetType): AssignmentView | undefined => open.find((r) => r.asset_type === type);
  return (
    <>
      <DetailSection title="Equipment">
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {(["truck", "trailer"] as const).map((type) => {
            const row = current(type);
            const href = assignHref(type);
            return (
              <Line
                key={type}
                label={assetTypeLabel(type)}
                value={row ? (row.unit_number ?? dash) : dash}
                full={row?.unit_number}
                since={row ? formatDate(row.started_at, tz) : null}
                actions={
                  <>
                    {href ? (
                      <Link href={href} scroll={false} className={buttonClass("secondary", "sm")} aria-label={`${row ? "Change" : "Assign"} ${type}`}>
                        {row ? "Change" : `Assign ${type}`}
                      </Link>
                    ) : null}
                    {row && canRelease ? <ReleaseButton assignmentId={row.id} label={`Release ${type}`} /> : null}
                  </>
                }
              />
            );
          })}
        </ul>
      </DetailSection>
      <AssignmentHistory
        title="Equipment history"
        more={more}
        items={closed.map((r) => ({
          id: r.id,
          title: (
            <>
              {assetTypeLabel(r.asset_type)} {r.unit_number ?? dash}
            </>
          ),
          full: r.unit_number ? `${assetTypeLabel(r.asset_type)} ${r.unit_number}` : null,
          period: periodLabel(r, tz),
          note: r.note,
        }))}
      />
    </>
  );
}

/**
 * A truck's or trailer's "Driver" (the current holder, with Release) and
 * "Driver history". The driver's name links to the driver only for a user who
 * can open /drivers.
 */
export async function UnitDriverSections({
  organizationId,
  type,
  unitId,
  tz,
  canRelease,
  canOpenDrivers,
}: {
  organizationId: string;
  type: AssetType;
  unitId: string;
  tz: string;
  canRelease: boolean;
  canOpenDrivers: boolean;
}): Promise<ReactNode> {
  const { open, closed, more } = await load(organizationId, type === "truck" ? { truckId: unitId } : { trailerId: unitId });
  const name = (r: AssignmentView) => (canOpenDrivers ? <Link href={`/drivers?tab=all&id=${r.driver_id}`}>{r.driver_name}</Link> : r.driver_name);
  // Dispatchers Task 6: a truck has two seats (0042), each its own row; a trailer has one holder ("Now").
  const seats: { label: string; row: AssignmentView | undefined }[] =
    type === "truck"
      ? [
          { label: "Driver", row: open.find((r) => r.seat !== "co") },
          { label: "Co-driver", row: open.find((r) => r.seat === "co") },
        ]
      : [{ label: "Now", row: open[0] }];
  return (
    <>
      <DetailSection title={type === "truck" ? "Drivers" : "Driver"}>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {seats.map(({ label, row }) => (
            <Line
              key={label}
              label={label}
              value={row ? name(row) : dash}
              full={row?.driver_name}
              since={row ? formatDate(row.started_at, tz) : null}
              actions={row && canRelease ? <ReleaseButton assignmentId={row.id} label={`Release ${type} from ${row.driver_name}`} /> : null}
            />
          ))}
        </ul>
      </DetailSection>
      <AssignmentHistory title="Driver history" more={more} items={closed.map((r) => ({ id: r.id, title: name(r), period: periodLabel(r, tz), note: r.note }))} />
    </>
  );
}
