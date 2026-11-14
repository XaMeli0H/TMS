import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { Pill } from "@/components/ui/pill";
import type { CardOffers } from "@/lib/loads/card";
import { crewProblem } from "@/lib/loads/status-machine";
import type { LoadListRow } from "@/types/database";

/** The id of the "Reassign before the next step." line, which the disabled step button refers to. */
export const crewBlockedId = (loadId: string) => `crew-blocked-${loadId}`;

/** "Marcus Hill · truck 1041 · trailer 27734": the parts the load has; "Crew" without any. */
export function crewTitle(l: LoadListRow): string {
  const parts = [l.driver_name, l.truck_unit ? `truck ${l.truck_unit}` : null, l.trailer_unit ? `trailer ${l.trailer_unit}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Crew";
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
              <Link href={assignHref} scroll={false} className="ml-auto font-[550] text-text2 underline-offset-2 hover:text-text hover:underline">
                {hasCrew ? "Change" : "Assign"}
              </Link>
            ) : null}
          </div>
        ) : null}
        {blocked ? (
          <p id={crewBlockedId(load.id)} className="m-0 font-semibold text-bad">
            Reassign before the next step.
          </p>
        ) : null}
        {crewExtra}
      </div>
    </DetailSection>
  );
}
