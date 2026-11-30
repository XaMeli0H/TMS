import Link from "next/link";
import { crewLabel } from "@/lib/dispatchers/defaults";
import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { Pill } from "@/components/ui/pill";
import { backCrewHint, type CardOffers } from "@/lib/loads/card";
import { statusNote } from "@/lib/loads/pickers";
import { crewProblem } from "@/lib/loads/status-machine";
import type { LoadListRow } from "@/types/database";

/** The id of the "Reassign before the next step." line, which the disabled step button refers to. */
export const crewBlockedId = (loadId: string) => `crew-blocked-${loadId}`;

/** "Marcus Hill · truck 1041 · trailer 27734" ("Lee / Ortiz · …" for a team): the parts the load has; "Crew" without any. */
export function crewTitle(l: LoadListRow): string {
  const parts = [crewLabel(l.driver_name, l.co_driver_name) || null, l.truck_unit ? `truck ${l.truck_unit}` : null, l.trailer_unit ? `trailer ${l.trailer_unit}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Crew";
}

/**
 * "Driver: suspended · truck: out of service": the crew members that are not
 * active, in the pickers' words; null when all are. Terminated and archived
 * have their own pills. load_list carries every unit's status.
 */
export function crewStatusLine(load: LoadListRow): string | null {
  const parts = [
    load.driver_id !== null && load.driver_status !== "terminated" ? ["driver", statusNote("driver", load.driver_status)] : null,
    load.truck_id !== null ? ["truck", statusNote("truck", load.truck_status)] : null,
    load.trailer_id !== null ? ["trailer", statusNote("trailer", load.trailer_status)] : null,
  ]
    .filter((p): p is [string, string] => p !== null && p[1] !== null)
    .map(([who, note]) => `${who}: ${note}`);
  if (parts.length === 0) return null;
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The crew section (the mockup's "<driver> · truck · trailer" block): pills
 * for a terminated or archived driver and archived units, the line that
 * blocks the next step, the Assign / Change link (`assign=1`) when offered,
 * then `crewExtra` (Phase 3: hours-of-service tiles).
 */
export function LoadCrew({ load, offers, assignHref, crewExtra }: { load: LoadListRow; offers: CardOffers; assignHref: string | null; crewExtra?: ReactNode }) {
  const pills: string[] = [];
  if (load.driver_status === "terminated") pills.push("Terminated");
  else if (load.driver_archived_at !== null) pills.push("Driver archived");
  if (load.truck_archived_at !== null) pills.push("Truck archived");
  if (load.trailer_archived_at !== null) pills.push("Trailer archived");
  const hasCrew = load.driver_id !== null || load.truck_id !== null || load.trailer_id !== null;
  const blocked = offers.next !== null && crewProblem(load) !== null;
  const statusLine = crewStatusLine(load);

  return (
    <DetailSection title={crewTitle(load)}>
      <div className="flex flex-col gap-1.5">
        {pills.length || assignHref || !hasCrew ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {!hasCrew ? <span className="text-muted">No crew assigned.</span> : null}
            {pills.map((p) => (
              <Pill key={p} tone="bad">
                {p}
              </Pill>
            ))}
            {assignHref ? (
              <Link href={assignHref} scroll={false} className="ml-auto font-[550] text-text2 underline-offset-2 hover:text-text hover:underline max-md:-my-2 max-md:-mr-2 max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-2">
                {hasCrew ? "Change" : "Assign"}
              </Link>
            ) : null}
          </div>
        ) : null}
        {statusLine ? <p className="m-0 text-secondary text-muted">{statusLine}</p> : null}
        {blocked ? (
          <p id={crewBlockedId(load.id)} className="m-0 font-semibold text-bad">
            Reassign before the next step.
          </p>
        ) : null}
        {backCrewHint(offers.backRefusal) ? <p className="m-0 font-semibold text-bad">{backCrewHint(offers.backRefusal)}</p> : null}
        {crewExtra}
      </div>
    </DetailSection>
  );
}
