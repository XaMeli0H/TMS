import type { SupabaseClient } from "@supabase/supabase-js";

// Reads of truck/trailer hooks for server components, as the signed-in user (RLS), each
// bound to the active room. A failed read throws a plain Error (the page's error boundary).

export interface HookRow {
  id: string;
  truck_id: string;
  truck_unit: string | null;
  trailer_id: string;
  trailer_unit: string | null;
  started_at: string;
  ended_at: string | null;
  note: string | null;
}

const COLUMNS = "id, truck_id, trailer_id, started_at, ended_at, note, trucks(unit_number), trailers(unit_number)";

type Embed = { unit_number: string } | { unit_number: string }[] | null;
type Raw = Omit<HookRow, "truck_unit" | "trailer_unit"> & { trucks: Embed; trailers: Embed };

const unit = (e: Embed): string | null => (Array.isArray(e) ? (e[0]?.unit_number ?? null) : (e?.unit_number ?? null));

function toRow(r: Raw): HookRow {
  return { id: r.id, truck_id: r.truck_id, truck_unit: unit(r.trucks), trailer_id: r.trailer_id, trailer_unit: unit(r.trailers), started_at: r.started_at, ended_at: r.ended_at, note: r.note };
}

async function openHook(supabase: SupabaseClient, orgId: string, column: "truck_id" | "trailer_id", id: string): Promise<HookRow | null> {
  const { data, error } = await supabase.from("truck_trailer_hooks").select(COLUMNS).eq("organization_id", orgId).eq(column, id).is("ended_at", null).maybeSingle();
  if (error) {
    console.error("[hooks] open hook read failed:", error.code, error.message);
    throw new Error("hook load failed");
  }
  return data ? toRow(data as unknown as Raw) : null;
}

/** The trailer now hooked to the truck, or null. */
export const openHookForTruck = (supabase: SupabaseClient, orgId: string, truckId: string) => openHook(supabase, orgId, "truck_id", truckId);

/** The truck the trailer is now hooked to, or null. */
export const openHookForTrailer = (supabase: SupabaseClient, orgId: string, trailerId: string) => openHook(supabase, orgId, "trailer_id", trailerId);

/** Newest first (started_at desc, id desc), at most `limit` hooks of one truck or trailer of room `orgId`. */
export async function listHooks(supabase: SupabaseClient, orgId: string, by: { truckId: string } | { trailerId: string }, limit = 50): Promise<HookRow[]> {
  const [column, id] = "truckId" in by ? ["truck_id", by.truckId] : ["trailer_id", by.trailerId];
  const { data, error } = await supabase
    .from("truck_trailer_hooks")
    .select(COLUMNS)
    .eq("organization_id", orgId)
    .eq(column, id)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(Math.max(1, Math.min(Number.isFinite(limit) ? Math.trunc(limit) : 50, 100)));
  if (error) {
    console.error("[hooks] list hooks failed:", error.code, error.message);
    throw new Error("hooks load failed");
  }
  return ((data ?? []) as unknown as Raw[]).map(toRow);
}
