import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The provider's link to a truck's last camera still, read with the service
 * role: no client can select the `url` column (migration 0037). Only the image
 * route calls this, after its own guard and room check; the link never goes to
 * a browser, a log or a response. Null when there is no row or the read fails.
 */
export async function readStillLink(organizationId: string, truckId: string): Promise<{ url: string; expiresAt: string } | null> {
  const { data, error } = await createAdminClient().from("truck_camera_stills").select("url, url_expires_at").eq("organization_id", organizationId).eq("truck_id", truckId).maybeSingle<{ url: string; url_expires_at: string }>();
  // The code only: the message of a failed read may quote the row.
  if (error) console.error("[stills] link read failed:", error.code);
  if (error || !data?.url) return null;
  return { url: data.url, expiresAt: data.url_expires_at };
}
