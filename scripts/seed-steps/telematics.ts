// Seed step 4: telematics (Phase 3). The Demo Carrier room gets an enabled
// simulator connection, the live demo's trucks, drivers and place
// (scripts/seed-data/live.ts, through seedMasterData), its three loads on the
// road (through the loads step's own writer) and one sync, run by the same
// function the app's "Sync now" uses, so positions and hours exist the moment
// the seed is done. The other room gets nothing: it has no connection.
//
// The connection: created when missing; a connection switched to another
// provider or off is put back to the simulator, enabled, and its sync state
// reset (reset_telematics_sync, as the settings screen does), so no sync can
// ever run against a provider from here. A saved Samsara token is left where
// it is. The sync is given a fetch that refuses everything: the simulator
// makes no request, and nothing in a seed may reach a provider.
//
// The live loads are matched by customer reference and never overwrite: a
// fresh one (seeded less than LIVE_REFRESH_AFTER_MS ago) is kept, so a second
// run creates nothing. One the seed left en route longer ago is archived and
// written again for this run's "now" (its windows were relative to the old
// run's; a day later all three trucks would have arrived and every window
// closed). One someone moved on and still under way is left alone (its truck
// must not get a second load in progress); a delivered or cancelled one stays
// as history and a new one is written. No other load is ever read or changed.
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIn } from "@/lib/format/datetime";
import { runRoomSync, type RoomSyncResult } from "@/lib/telematics/sync-core";
import type { LoadStatus } from "@/types/database";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { buildLiveSeed, LIVE_FLEET, LIVE_LOADS, liveLoadAction } from "../seed-data/live";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import { writeLoad } from "./loads";
import { memberIdByEmail, seedMasterData } from "./master-data";

type Log = { created(what: string): void; restored(what: string): void; note(what: string): void };
const silent: Log = { created: () => {}, restored: () => {}, note: () => {} };

/** Who dispatches the live loads. */
const DISPATCHER = "dispatch@demo.tms.local";

/** The seed never calls out: a request reaching this is refused like a network failure. */
const refuseFetch: typeof fetch = async () => {
  throw new TypeError("fetch failed: the seed makes no network requests");
};

type ConnectionRow = { id: string; provider: string; config: { baseUrl?: string } | null; is_enabled: boolean };

/** An enabled simulator connection for the room: created, or put back. Returns what it did. */
async function ensureSimulator(admin: SupabaseClient, organizationId: string, log: Log): Promise<"created" | "restored" | "kept"> {
  const conn = must(
    await admin.from("telematics_connections").select("id, provider, config, is_enabled").eq("organization_id", organizationId).maybeSingle(),
    "telematics connection",
  ) as ConnectionRow | null;
  if (!conn) {
    must(await admin.from("telematics_connections").insert({ organization_id: organizationId, provider: "simulator", config: {}, is_enabled: true }).select("id").single(), "create the simulator connection");
    log.created("simulator connection");
    return "created";
  }
  const providerChanged = conn.provider !== "simulator" || (conn.config?.baseUrl ?? "") !== "";
  if (!providerChanged && conn.is_enabled) return "kept";
  const updated = must(
    await admin
      .from("telematics_connections")
      .update({ provider: "simulator", config: {}, is_enabled: true })
      .eq("organization_id", organizationId)
      .eq("id", conn.id)
      .select("id"),
    "put back the simulator connection",
  ) as { id: string }[];
  if (updated.length !== 1) throw new Error("put back the simulator connection: the row changed meanwhile");
  // A provider change forgets the old provider's cursor, wait and error (the settings screen does the same).
  if (providerChanged) must(await admin.rpc("reset_telematics_sync", { p_org: organizationId }), "reset the sync state");
  log.restored(`simulator connection (was ${conn.provider}${conn.is_enabled ? "" : ", off"})`);
  return "restored";
}

/** Ids of the room's live rows by key, for the live loads. */
async function lookup(admin: SupabaseClient, organizationId: string) {
  const by = async (table: string, key: string, values: string[]) => {
    const rows = must(
      await admin.from(table).select(`id, ${key}, archived_at${table === "customers" ? ", status" : ""}`).eq("organization_id", organizationId).in(key, values).order("id"),
      `${table} of the live loads`,
    ) as unknown as Record<string, string | null>[];
    // Live rows only; a customer a dispatcher could pick (not do-not-use).
    const usable = rows.filter((r) => r.archived_at === null && r.status !== "do_not_use");
    return Object.fromEntries(usable.map((r) => [r[key] as string, r.id as string]));
  };
  const customers = await by("customers", "name", [...new Set(LIVE_LOADS.map((l) => l.customer))]);
  const places = await by("places", "name", [...new Set(LIVE_LOADS.flatMap((l) => [l.from, l.to]))]);
  const drivers = await by("drivers", "driver_number", LIVE_LOADS.map((l) => l.driver));
  const trucks = await by("trucks", "unit_number", LIVE_LOADS.map((l) => l.truck));
  const driverIds = Object.values(drivers);
  const held = driverIds.length
    ? (must(
        await admin
          .from("equipment_assignments")
          .select("driver_id, truck_id")
          .eq("organization_id", organizationId)
          .eq("asset_type", "truck")
          .is("ended_at", null)
          .in("driver_id", driverIds)
          .order("driver_id"),
        "open truck assignments of the live drivers",
      ) as { driver_id: string; truck_id: string | null }[])
    : [];
  return { customers, places, drivers, trucks, truckOf: new Map(held.map((h) => [h.driver_id, h.truck_id])) };
}

/** The newest non-archived load with this reference, with its pickup's departure. */
async function newestLive(admin: SupabaseClient, organizationId: string, ref: string): Promise<{ id: string; status: LoadStatus; pickupDepartedAt: string | null } | null> {
  const rows = must(
    await admin
      .from("loads")
      .select("id, status, created_at")
      .eq("organization_id", organizationId)
      .eq("customer_ref", ref)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
    `live load ${ref}`,
  ) as { id: string; status: LoadStatus }[];
  if (rows.length === 0) return null;
  const pickup = must(
    await admin.from("load_stops").select("departed_at").eq("organization_id", organizationId).eq("load_id", rows[0].id).eq("sequence", 1).maybeSingle(),
    `pickup of ${ref}`,
  ) as { departed_at: string | null } | null;
  return { id: rows[0].id, status: rows[0].status, pickupDepartedAt: pickup?.departed_at ?? null };
}

/**
 * The live demo of one room as of `now`: the simulator connection, the live
 * fleet, the three live loads, then one manual sync. Returns how many rows it
 * created (0 on a second run within LIVE_REFRESH_AFTER_MS) and the sync's
 * result.
 */
export async function seedTelematics(
  admin: SupabaseClient,
  organizationId: string,
  now: Date,
  log: Log = silent,
  tz = "America/Chicago",
): Promise<{ created: number; sync: RoomSyncResult }> {
  let created = 0;
  if ((await ensureSimulator(admin, organizationId, log)) === "created") created++;

  created += (await seedMasterData(admin, organizationId, LIVE_FLEET, todayIn(tz, now), log)).created;

  const { loads: plans } = buildLiveSeed(now);
  const ids = await lookup(admin, organizationId);
  const dispatcher = await memberIdByEmail(admin, organizationId, DISPATCHER).catch(() => null);
  let loadsCreated = 0;
  for (const l of LIVE_LOADS) {
    const existing = await newestLive(admin, organizationId, l.ref);
    const action = liveLoadAction(existing, now);
    if (action === "keep") continue;
    if (action === "leave") {
      log.note(`left live load ${l.ref} alone: someone moved it on (${existing!.status})`);
      continue;
    }
    const gone = [
      ids.customers[l.customer] ? null : `customer ${l.customer}`,
      ids.places[l.from] ? null : `place ${l.from}`,
      ids.places[l.to] ? null : `place ${l.to}`,
      ids.drivers[l.driver] ? null : `driver ${l.driver}`,
      ids.trucks[l.truck] ? null : `truck ${l.truck}`,
    ].filter((x): x is string => x !== null);
    if (gone.length === 0 && ids.truckOf.get(ids.drivers[l.driver]) !== ids.trucks[l.truck]) gone.push(`${l.driver} holding truck ${l.truck}`);
    if (gone.length > 0) {
      log.note(`skipped live load ${l.ref}: ${gone.join(", ")} is not available`);
      continue;
    }
    if (action === "refresh") {
      // Only the row the seed left as it was: still en route, not archived.
      const archived = must(
        await admin
          .from("loads")
          .update({ archived_at: now.toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", existing!.id)
          .eq("status", "en_route_to_receiver")
          .is("archived_at", null)
          .select("id"),
        `archive the old ${l.ref}`,
      ) as { id: string }[];
      if (archived.length !== 1) {
        log.note(`left live load ${l.ref} alone: it changed while the seed ran`);
        continue;
      }
      log.restored(`live load ${l.ref} (the old one is archived; its windows had passed)`);
    }
    const p = plans.find((x) => x.ref === l.ref)!;
    await writeLoad(admin, organizationId, p, {
      customer: ids.customers[l.customer],
      driver: ids.drivers[l.driver],
      truck: ids.trucks[l.truck],
      trailer: null,
      dispatcher,
      places: [ids.places[l.from], ids.places[l.to]],
      type: "spot",
      commodity: l.commodity,
      weight: l.weightLb,
      notes: null,
    });
    if (action === "create") loadsCreated++;
  }
  if (loadsCreated > 0) log.created(`${loadsCreated} live load${loadsCreated === 1 ? "" : "s"}`);
  created += loadsCreated;

  // One sync now, for this room only (never the sweep over every enabled room).
  const sync = await runRoomSync(admin, organizationId, { manual: true, fetch: refuseFetch });
  if (!sync.ok && !sync.skipped) throw new Error(`telematics sync failed: ${sync.code ?? "internal"}`);
  return { created, sync };
}

/** Seeds the live demo in the Demo Carrier room after the loads. */
export async function seedTelematicsStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id, name } = foundation.rooms.demo;
  const log: Log = {
    created: (what) => ctx.created(`${what} in ${name}`),
    restored: (what) => ctx.restored(`${what} in ${name}`),
    note: (what) => console.log(`  ${what} in ${name}`),
  };
  const r = await seedTelematics(ctx.svc, id, new Date(), log, room.timezone);
  console.log(`  ${name} telematics: created ${r.created}`);
  console.log(
    r.sync.ok
      ? `  ${name} telematics sync: ${r.sync.positions} positions, ${r.sync.clocks} driver clocks`
      : `  ${name} telematics sync skipped: a sync ran moments ago (the positions are fresh)`,
  );
}
