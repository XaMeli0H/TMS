import type { SupabaseClient } from "@supabase/supabase-js";
import type { TrailerOption } from "@/components/fleet/hook-trailer-dialog";
import type { TruckOption } from "@/components/fleet/hook-to-truck-dialog";
import type { DriverOption } from "@/components/fleet/assign-driver-dialog";
import { driverName } from "@/lib/drivers/model";
import { readAll } from "@/lib/supabase/paged";

// Readers that fill the pickers of the hook and assign dialogs, as the signed-in user (RLS),
// each bound to room `orgId`. A failed read throws a plain Error (the page's error boundary).

type Embed = { unit_number: string } | { unit_number: string }[] | null;
const unit = (e: Embed): string | null => (Array.isArray(e) ? (e[0]?.unit_number ?? null) : (e?.unit_number ?? null));

type Unit = { id: string; unit_number: string; status: string };
type OpenHook = { truck_id: string; trailer_id: string; trucks: Embed; trailers: Embed };

async function read<T>(what: string, page: Parameters<typeof readAll<T>>[0]): Promise<T[]> {
  try {
    return await readAll<T>(page);
  } catch (e) {
    console.error(`[hook-options] ${what} read failed:`, e instanceof Error ? e.message : e);
    throw new Error(`${what} load failed`);
  }
}

const openHooks = (supabase: SupabaseClient, orgId: string) =>
  read<OpenHook>("hooks", (from, to) =>
    supabase.from("truck_trailer_hooks").select("truck_id, trailer_id, trucks(unit_number), trailers(unit_number)").eq("organization_id", orgId).is("ended_at", null).order("id").range(from, to),
  );

const trucksOf = (supabase: SupabaseClient, orgId: string) =>
  read<Unit>("trucks", (from, to) =>
    supabase.from("trucks").select("id, unit_number, status").eq("organization_id", orgId).is("archived_at", null).order("unit_number").order("id").range(from, to),
  );

const trailersOf = (supabase: SupabaseClient, orgId: string) =>
  read<Unit>("trailers", (from, to) =>
    supabase.from("trailers").select("id, unit_number, status").eq("organization_id", orgId).is("archived_at", null).order("unit_number").order("id").range(from, to),
  );

/** Live trailers of the room, each with the truck it is hooked to now (or null). */
export async function listTrailerOptions(supabase: SupabaseClient, orgId: string): Promise<TrailerOption[]> {
  const [trailers, hooks] = await Promise.all([trailersOf(supabase, orgId), openHooks(supabase, orgId)]);
  const byTrailer = new Map(hooks.map((h) => [h.trailer_id, h]));
  return trailers.map((t) => {
    const h = byTrailer.get(t.id);
    return { id: t.id, unit_number: t.unit_number, status: t.status, hookedTo: h ? { truckId: h.truck_id, unitNumber: unit(h.trucks) ?? "" } : null };
  });
}

/** Live trucks of the room, each with the trailer hooked to it now (or null). */
export async function listTruckOptions(supabase: SupabaseClient, orgId: string): Promise<TruckOption[]> {
  const [trucks, hooks] = await Promise.all([trucksOf(supabase, orgId), openHooks(supabase, orgId)]);
  const byTruck = new Map(hooks.map((h) => [h.truck_id, h]));
  return trucks.map((t) => {
    const h = byTruck.get(t.id);
    return { id: t.id, unit_number: t.unit_number, status: t.status, trailer: h ? { id: h.trailer_id, unitNumber: unit(h.trailers) ?? "" } : null };
  });
}

/** Active-ish drivers of the room (not archived, not terminated) with the truck they hold and its trailer. */
export async function listDriverOptions(supabase: SupabaseClient, orgId: string): Promise<DriverOption[]> {
  const [drivers, held, hooks] = await Promise.all([
    read<{ id: string; first_name: string; last_name: string; status: string }>("drivers", (from, to) =>
      supabase
        .from("drivers")
        .select("id, first_name, last_name, status")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .neq("status", "terminated")
        .order("last_name")
        .order("first_name")
        .order("id")
        .range(from, to),
    ),
    read<{ driver_id: string; truck_id: string; trucks: Embed }>("assignments", (from, to) =>
      supabase
        .from("equipment_assignments")
        .select("driver_id, truck_id, seat, trucks(unit_number)")
        .eq("organization_id", orgId)
        .eq("asset_type", "truck")
        .is("ended_at", null)
        .order("id")
        .range(from, to),
    ),
    openHooks(supabase, orgId),
  ]);
  const truckOf = new Map(held.map((a) => [a.driver_id, a]));
  const trailerOf = new Map(hooks.map((h) => [h.truck_id, h]));
  return drivers.map((d) => {
    const a = truckOf.get(d.id);
    return {
      id: d.id,
      name: driverName(d),
      status: d.status,
      truckId: a ? a.truck_id : null,
      truckUnit: a ? unit(a.trucks) : null,
      truckTrailerUnit: a ? (unit(trailerOf.get(a.truck_id)?.trailers ?? null) ?? null) : null,
      truckTrailerId: a ? (trailerOf.get(a.truck_id)?.trailer_id ?? null) : null,
    };
  });
}
