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
// The live loads are the seed's own rows only (isSeedsLiveLoad: the
// reference AND the live driver and truck AND the builder's fixed offset
// between booking and the pickup's departure); any other load with a LIVE-…
// reference is a user's, left alone with a note. The seed's row never gets
// overwritten: a fresh one (seeded less than LIVE_REFRESH_AFTER_MS ago) is
// kept, so a second run creates nothing. One the seed left en route longer ago
// is archived and written again for this run's "now" (its windows were
// relative to the old run's; LIVE-RISK turns Late about 6 h 15 min after the
// seed); an edit someone made to it meanwhile (notes, windows) goes with it,
// and each refresh takes three new load numbers. One someone moved on and
// still under way is left alone; a delivered or cancelled one stays as history
// and a new one is written, unless its truck is on another load under way
// meanwhile (one load under way per truck): then it is skipped with a note.
// Nothing else is changed.
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIn } from "@/lib/format/datetime";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { runRoomSync, type RoomSyncResult } from "@/lib/telematics/sync-core";
import type { LoadStatus } from "@/types/database";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { buildLiveSeed, isSeedsLiveLoad, LIVE_FLEET, LIVE_LOADS, liveLoadAction } from "../seed-data/live";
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
      // The automatic import stays off: a seed never adds trucks from a provider.
      .update({ provider: "simulator", config: {}, is_enabled: true, auto_import: false })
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

type LiveCandidate = { id: string; load_number: string | null; status: LoadStatus; pickupDepartedAt: string | null };

/**
 * The newest non-archived load with this reference that the seed itself
 * wrote (isSeedsLiveLoad: the reference, the live driver and truck, and the
 * builder's fixed booking offset), and the others with the reference, which
 * the seed never touches (a reference is not unique: anyone may type it).
 */
async function seedsLive(
  admin: SupabaseClient,
  organizationId: string,
  ref: string,
  ids: { driverId: string | undefined; truckId: string | undefined },
): Promise<{ own: LiveCandidate | null; others: LiveCandidate[] }> {
  const rows = must(
    await admin
      .from("loads")
      .select("id, load_number, status, customer_ref, driver_id, truck_id, created_at")
      .eq("organization_id", organizationId)
      .eq("customer_ref", ref)
      .is("archived_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(50),
    `live load ${ref}`,
  ) as { id: string; load_number: string | null; status: LoadStatus; customer_ref: string | null; driver_id: string | null; truck_id: string | null; created_at: string }[];
  if (rows.length === 0) return { own: null, others: [] };
  const pickups = must(
    await admin
      .from("load_stops")
      .select("load_id, departed_at")
      .eq("organization_id", organizationId)
      .eq("sequence", 1)
      .in(
        "load_id",
        rows.map((r) => r.id),
      )
      .order("load_id"),
    `pickups of ${ref}`,
  ) as { load_id: string; departed_at: string | null }[];
  const departed = new Map(pickups.map((p) => [p.load_id, p.departed_at]));
  let own: LiveCandidate | null = null;
  const others: LiveCandidate[] = [];
  for (const r of rows) {
    const c = { id: r.id, load_number: r.load_number, status: r.status, pickupDepartedAt: departed.get(r.id) ?? null };
    const mine =
      own === null && ids.driverId !== undefined && ids.truckId !== undefined && isSeedsLiveLoad({ ...r, pickupDepartedAt: c.pickupDepartedAt }, { ref, driverId: ids.driverId, truckId: ids.truckId });
    if (mine) own = c;
    else others.push(c);
  }
  return { own, others };
}

/** Loads under way (ACTIVE_STATUSES) on this truck other than `except`: a live load is never written beside one. */
async function otherLoadsUnderWay(admin: SupabaseClient, organizationId: string, truckId: string, except: string | null): Promise<string[]> {
  let q = admin
    .from("loads")
    .select("id, load_number")
    .eq("organization_id", organizationId)
    .eq("truck_id", truckId)
    .is("archived_at", null)
    .in("status", [...ACTIVE_STATUSES]);
  if (except) q = q.neq("id", except);
  const rows = must(await q.order("id").limit(10), "loads under way on a live truck") as { id: string; load_number: string | null }[];
  return rows.map((r) => r.load_number ?? r.id);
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
  const dispatcher = await memberIdByEmail(admin, organizationId, DISPATCHER).catch((e: unknown) => {
    log.note(`the live loads get no dispatcher (${e instanceof Error ? e.message : String(e)})`);
    return null;
  });
  let loadsCreated = 0;
  for (const l of LIVE_LOADS) {
    const { own: existing, others } = await seedsLive(admin, organizationId, l.ref, { driverId: ids.drivers[l.driver], truckId: ids.trucks[l.truck] });
    for (const o of others) log.note(`left load ${o.load_number ?? o.id} alone: it carries the reference ${l.ref} but the seed did not write it`);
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
    // One load under way per truck (ruling 4): never beside a load someone else put on it.
    const busy = await otherLoadsUnderWay(admin, organizationId, ids.trucks[l.truck], action === "refresh" ? existing!.id : null);
    if (busy.length > 0) {
      log.note(`skipped live load ${l.ref}: truck ${l.truck} is on load ${busy.join(", ")}, which is under way`);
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
  /** "18 trailer points", or "0 trailer points (skipped: budget)" when the best-effort step gave up. */
  const step = (count: number | undefined, what: string, skipped: string | undefined) => `${count ?? 0} ${what}${skipped ? ` (skipped: ${skipped})` : ""}`;
  console.log(
    r.sync.ok
      ? `  ${name} telematics sync: ${r.sync.positions} positions, ${r.sync.clocks} driver clocks, ${step(r.sync.trailers, "trailer points", r.sync.trailersSkipped)}, ${step(r.sync.stills, "camera stills", r.sync.stillsSkipped)}`
      : `  ${name} telematics sync skipped: a sync ran moments ago (the positions are fresh)`,
  );
}
