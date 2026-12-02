import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { listFleetLayout, listFleetOptions } from "@/lib/fleet/queries";
import { FleetLists } from "./fleet-lists";

export const metadata: Metadata = { title: "Fleet lists · Settings · TMS" };

/** The room's own trailer types and ownership names (0032). Room admins see them; admin: edit changes them. */
export default async function FleetListsPage() {
  const s = await requireModule("admin");
  const [options, trailerTypes, ownership] = await Promise.all([
    listFleetOptions(s.organization.id),
    listFleetLayout(s.organization.id, "trailer_type"),
    listFleetLayout(s.organization.id, "ownership"),
  ]);
  return (
    <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
      <div className="flex max-w-[560px] flex-col gap-4">
        <p className="m-0 text-secondary text-muted">
          Names your company uses besides the built-in ones. They show in the truck and trailer forms in the order set here; a built-in name can be left out of the forms. An archived name leaves the forms;
          units that have it keep it.
        </p>
        <FleetLists
          layouts={{ trailer_type: trailerTypes, ownership }}
          options={options.map((o) => ({ id: o.id, kind: o.kind, label: o.label, archived_at: o.archived_at, updated_at: o.updated_at }))}
          readOnly={!hasModuleAccess(s, "admin", "edit")}
        />
      </div>
    </div>
  );
}
