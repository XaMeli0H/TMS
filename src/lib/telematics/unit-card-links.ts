import "server-only";

// The live map's unit card and the room's telematics connection: Samsara's
// web app and Video Library links, and whether "Request new photo" can work
// for the truck. The connection row is readable by room admins only (0009's
// policy), while the card is a dispatcher's screen, so this reads it with the
// service key and gives back only these three facts, never the config or the
// token.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { regionOfBaseUrl } from "./settings";
import type { TelematicsProvider } from "./types";

const WEB_HOSTS = { us: "cloud.samsara.com", eu: "cloud.eu.samsara.com", ca: "cloud.ca.samsara.com" } as const;

/** Samsara's web app for the saved region (its API host's `api.` becomes `cloud.`); null for a custom base URL. */
export function samsaraWebUrl(baseUrl: string | undefined | null): string | null {
  const region = regionOfBaseUrl(baseUrl);
  return region === "custom" ? null : `https://${WEB_HOSTS[region]}`;
}

export type UnitCardTelematics = {
  /** Null unless the room's provider is Samsara. */
  samsara: { webUrl: string; videoLibraryUrl: string | null } | null;
  /** The connection is on, its provider can take a photo request, and the truck is linked to a vehicle. */
  canRequestPhoto: boolean;
};

const NONE: UnitCardTelematics = { samsara: null, canRequestPhoto: false };

export async function unitCardTelematics(organizationId: string, truckId: string, deps: { admin?: SupabaseClient } = {}): Promise<UnitCardTelematics> {
  try {
    const admin = deps.admin ?? createAdminClient();
    const [conn, truck] = await Promise.all([
      admin
        .from("telematics_connections")
        .select("provider, config, is_enabled, video_library_url")
        .eq("organization_id", organizationId)
        .maybeSingle<{ provider: TelematicsProvider; config: { baseUrl?: string } | null; is_enabled: boolean; video_library_url: string | null }>(),
      admin
        .from("trucks")
        .select("id, external_vehicle_id")
        .eq("organization_id", organizationId)
        .eq("id", truckId)
        .is("archived_at", null)
        .maybeSingle<{ id: string; external_vehicle_id: string | null }>(),
    ]);
    if (conn.error || truck.error) throw new Error((conn.error ?? truck.error)!.message);
    const c = conn.data;
    if (!c) return NONE;
    const webUrl = c.provider === "samsara" ? samsaraWebUrl(c.config?.baseUrl) : null;
    return {
      samsara: webUrl ? { webUrl, videoLibraryUrl: c.video_library_url ?? null } : null,
      // A simulator vehicle is "sim-<truck id>" (as the sync matches it): every truck of the room is linked.
      canRequestPhoto: c.is_enabled && !!truck.data && (c.provider === "simulator" || (c.provider === "samsara" && !!truck.data.external_vehicle_id?.trim())),
    };
  } catch (e) {
    console.error("[live] unit card telematics read failed:", e instanceof Error ? e.message : "unknown");
    return NONE;
  }
}
