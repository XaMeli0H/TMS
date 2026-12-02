import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/supabase/paged";
import type { RateConContext, RateConPlace } from "./rate-con-draft";

/** The room's live customers and places (not zones) a rate confirmation is matched against; paged, ordered, room-filtered. */
export async function rateConContext(db: SupabaseClient, organizationId: string): Promise<RateConContext> {
  const [customers, places] = await Promise.all([
    readAll<RateConContext["customers"][number]>((from, to) =>
      db.from("customers").select("id, name, mc_number").eq("organization_id", organizationId).is("archived_at", null).order("id").range(from, to),
    ),
    readAll<RateConPlace>((from, to) =>
      db
        .from("places")
        .select("id, name, address_line1, city, state, zip, timezone, lat, lng, is_banned")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .is("zone_kind", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  return { customers, places };
}
