import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { LoadProfitRow } from "@/types/database";
import { canSeeProfit } from "./view";

/**
 * The estimated profit of these loads (at most 200) of the active room, or
 * null for a person without both rights: nothing is asked then. A failed read
 * is logged and gives null too, so the card opens without the figure.
 */
export async function getLoadProfit(session: OrgSessionContext, loadIds: string[]): Promise<LoadProfitRow[] | null> {
  if (!canSeeProfit(session)) return null;
  if (loadIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("load_profit", { p_org: session.organization.id, p_load_ids: loadIds });
  if (error) {
    console.error("[profit] read failed:", error.code, error.message);
    return null;
  }
  return (data ?? []) as LoadProfitRow[];
}
