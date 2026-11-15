import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { activeLoadOf } from "@/lib/masterdata/mutate";
import type { EntityTable } from "@/lib/masterdata/types";
import { createClient } from "@/lib/supabase/server";
import { ArchiveButton } from "./archive-button";
import { ArchiveDialog } from "./archive-dialog";
import type { DetailCtx } from "./master-list-page";

export type ArchiveEntity = "driver" | "truck" | "trailer" | "customer" | "place" | "team";

/**
 * What archiving does to each kind of record, in the confirmation, and only
 * what is true: a driver, truck or trailer loses its open equipment
 * assignments if it has any (the database closes them), and Restore does not
 * bring them back; an archived truck is not on the live map (live_truck_list).
 */
export const ARCHIVE_CONSEQUENCE: Record<ArchiveEntity, string> = {
  driver: "Any truck or trailer they hold is released. Restore brings the driver back, not the truck and trailer.",
  truck: "If a driver holds it, it is released. It leaves the live map. Restore brings the truck back, not the driver assignment.",
  trailer: "If a driver holds it, it is released. Restore brings the trailer back, not the driver assignment.",
  customer: "It can no longer be chosen for a load. Loads that name it keep it. Restore brings it back.",
  place: "It can no longer be chosen as a stop. Loads that use it keep it. Restore brings it back.",
  team: "It can no longer be chosen for a driver. Its drivers keep it on file. Restore brings it back.",
};

/** "This truck is on load 2611-00007. Reassign the load first." */
export const archiveRefusal = (entity: ArchiveEntity, loadNumber: string) => `This ${entity} is on load ${loadNumber}. Reassign the load first.`;

/** `?archive=1` beside `?id=`: the confirmation is open. */
const confirming = (sp: DetailCtx["searchParams"]) => (Array.isArray(sp.archive) ? sp.archive[0] : sp.archive) === "1";

/**
 * Archive or Restore in a detail panel's footer (edit rights are the
 * caller's check). Archive asks first: it opens a URL-driven confirmation
 * (`archive=1`) that names what archiving this kind of record does; for a
 * driver, truck or trailer on a load that is neither delivered nor cancelled
 * it says which load and offers no Archive (the action refuses as well).
 * Restore needs no confirmation.
 */
export async function ArchiveControl(p: {
  id: string;
  archived: boolean;
  action: (id: string, archived: boolean) => Promise<void>;
  entity: ArchiveEntity;
  /** "1041", "Marcus Hill", "TQL": how the record is named in the dialog's title. */
  name: string;
  table: EntityTable;
  c: DetailCtx;
}): Promise<ReactNode> {
  if (p.archived) return <ArchiveButton id={p.id} archived action={p.action} />;
  const open = confirming(p.c.searchParams);
  let refusal: string | null = null;
  if (open) {
    const busy = await activeLoadOf({ supabase: await createClient(), organizationId: p.c.organizationId }, p.table, p.id);
    // A failed read leaves the check to the action, which refuses on the same read.
    if (busy.ok && busy.loadNumber !== null) refusal = archiveRefusal(p.entity, busy.loadNumber);
  }
  return (
    <>
      <Link href={p.c.href({ archive: "1", edit: null, new: null })} scroll={false} className={buttonClass("danger")}>
        Archive
      </Link>
      {open ? (
        <ArchiveDialog
          key={p.id}
          id={p.id}
          title={`Archive ${p.entity} ${p.name}`}
          consequence={ARCHIVE_CONSEQUENCE[p.entity]}
          refusal={refusal}
          action={p.action}
          closeHref={p.c.href({ archive: null })}
        />
      ) : null}
    </>
  );
}
