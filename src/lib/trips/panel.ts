import "server-only";
import type { TripPanelView } from "@/components/trips/trip-panel";
import { stopTimes } from "@/components/loads/load-stops";
import { appleMapsConfigured } from "@/lib/maps/apple-token";
import { createClient } from "@/lib/supabase/server";
import type { OrgSessionContext } from "@/lib/auth/session";
import { getLoadProfit } from "@/lib/profit/queries";
import { tripProfit } from "@/lib/profit/view";
import { tripTotals } from "./plan";
import { getTrip, getTripCandidates } from "./queries";
import { tripRoute } from "./recalc";
import { panelLoads, panelStops } from "./view";

/**
 * The trip panel's view (`/loads?trip=<id>`) for the session's room, or
 * null when the trip is not there. Each stop's window is formatted here, in
 * the stop's zone, so the server and the browser render the same text.
 */
export async function getTripPanel(session: OrgSessionContext, tripId: string): Promise<TripPanelView | null> {
  const organizationId = session.organization.id;
  const supabase = await createClient();
  const detail = await getTrip(organizationId, tripId, supabase);
  if (!detail) return null;
  const ids = detail.loads.map((l) => l.id);
  const [candidates, route, profit] = await Promise.all([getTripCandidates(organizationId, detail), tripRoute(supabase, organizationId, detail), getLoadProfit(session, ids)]);
  const views = detail.stopViews ?? {};
  const customers = detail.customers ?? {};
  return {
    trip: { id: detail.trip.id, trip_number: detail.trip.trip_number, updated_at: detail.trip.updated_at },
    stops: panelStops(detail.stops, detail.order, detail.loads).map((s) => {
      const v = views[s.stop_id];
      return { ...s, place: v ? `${v.place_name}, ${v.place_city}, ${v.place_state}` : s.name, window: v ? stopTimes(v) : "" };
    }),
    loads: panelLoads(detail.loads).map((l) => ({ ...l, customer: customers[l.id] ?? "", href: `/loads?id=${l.id}` })),
    totals: tripTotals(detail.loads, new Map(detail.loads.map((l) => [l.id, l]))),
    profit: profit === null ? null : { cents: tripProfit(profit, ids) },
    candidates,
    route,
    appleMaps: appleMapsConfigured(),
  };
}
