"use server";

import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { MAX_STOPS } from "@/lib/loads/model";
import { getLoadFormOptions, getPlacesById } from "@/lib/loads/queries";
import { plannedMiles, routeStops, type PlannedLeg } from "@/lib/loads/route";
import { routeFor } from "@/lib/loads/route-server";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// The load form's planned miles: road legs from Apple (cached per room in
// route_legs), straight legs as the fallback, within ROUTE_BUDGET_MS. Read-only
// for the load (route_legs is a cache), so it is guarded and never audited.
// saveLoad recomputes untouched miles itself; this only shows them early.

export type EstimateInput = { stops: { place_id: string; stop_type: "pickup" | "delivery" }[]; truck_id: string | null; load_id: string | null };

function valid(input: unknown): input is EstimateInput {
  if (!input || typeof input !== "object") return false;
  const { stops, truck_id, load_id } = input as Record<string, unknown>;
  if (!Array.isArray(stops) || stops.length > MAX_STOPS) return false;
  const stopOk = (s: unknown) => !!s && typeof s === "object" && typeof (s as { place_id?: unknown }).place_id === "string" && ["pickup", "delivery"].includes((s as { stop_type?: unknown }).stop_type as string);
  const idOk = (x: unknown) => x === null || (typeof x === "string" && isUuid(x));
  return stops.every(stopOk) && idOk(truck_id) && idOk(load_id);
}

/** Planned loaded and empty miles of the posted stops and truck, with the legs for the route map. */
export async function estimateLoadRoute(input: EstimateInput): Promise<{ loaded_mi: number | null; empty_mi: number | null; legs: PlannedLeg[] }> {
  const s = await assertModule("loads", "edit");
  if (!valid(input)) throw new ActionError("invalid");
  const organizationId = s.organization.id;
  try {
    const places = await getPlacesById(organizationId, input.stops.map((x) => x.place_id.trim()));
    const stops = routeStops(input.stops.map((x) => ({ ...x, place_id: x.place_id.trim().toLowerCase() })), new Map(places.map((p) => [p.id.toLowerCase(), p])));
    // The truck's last drop leaves out the load being edited, as the form's options do.
    const lastDrop = input.truck_id === null ? null : ((await getLoadFormOptions(organizationId, input.load_id)).trucks.find((t) => t.id === input.truck_id)?.last_drop ?? null);
    const legs = await routeFor(await createClient(), organizationId, stops, lastDrop);
    return { ...plannedMiles(legs, stops), legs };
  } catch (e) {
    if (e instanceof ActionError) throw e;
    console.error("[load-route] estimate failed:", e instanceof Error ? e.message : String(e));
    throw new ActionError("estimate_failed");
  }
}
