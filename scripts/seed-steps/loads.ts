// Seed step 3: loads (Phase 2). The loads of both demo rooms, exactly as
// scripts/seed-data/loads.ts lists and plans them (with the twelve weeks of
// history of scripts/seed-data/history.ts): the load row with its final
// status, billing status, stamps and crew, its stops and charges, and one
// load_status_events row per replayed step.
//
// Written with the service key, on purpose. The app's own path (save_load,
// advance_load, set_load_billing_status) stamps everything with the clock of
// the moment, so it cannot write a week that already happened. As the service
// role the seed passes what binds only signed-in clients (0008 §9: the
// refusing triggers test `authenticated`; log_load_status_change() skips the
// service role, so the events written here are the only history), and the
// plan itself satisfies every rule those would check: the status matches the
// stamps (replayed through `advance`), sequences 1..n for stops and charges
// (charges numbered explicitly, never by the trigger), a pickup first and a
// delivery last, a driver and a truck from assigned on, delivered_at and
// cancelled_at exactly with their statuses, billing only after delivery,
// customers neither archived nor do-not-use, places not archived. Still
// active in the database for the service role: the table checks, the foreign
// keys, the load number (loads_assign_load_number, from created_at, so the
// numbers follow the booking months) and booked ↔ assigned following the crew
// (a load is never inserted booked with a crew).
//
// Idempotent, and it never overwrites: a load whose customer reference
// already exists in the room (live, archived, cancelled, edited, moved on by
// the screens or the end-to-end checks) is left exactly as it is. Only a
// missing reference is created. A load whose customer, place, driver or units
// are gone (archived since) is skipped with a note, except in a room that had
// none of the seed's loads before the run: there every load must be written,
// and a skip stops the seed with an error. A load that fails half way is
// removed again (its events, then the load with its stops and charges; both
// deletes checked, and an error names the load's id when that fails too), so
// a rerun can create it whole; a load with the reference but without stops
// (such a leftover; no screen can save one) does not count as seeded and is
// removed and written again by the next run.
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIn } from "@/lib/format/datetime";
import { readAll } from "@/lib/supabase/paged";
import { DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { HISTORY_LOADS } from "../seed-data/history";
import { DEMO_LOADS, OTHER_ROOM_LOADS, planLoad, planRoom, SALES_REP_BY_CUSTOMER, type PlannedLoad, type SeedFleet, type SeedLoad } from "../seed-data/loads";
import { plannerLoads } from "../seed-data/planner";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import { memberIdByEmail } from "./master-data";

/** The data each room gets: its loads of this week (loads.ts) and its twelve weeks of history (history.ts). */
export const LOADS_BY_ROOM: Record<RoomKey, readonly SeedLoad[]> = {
  demo: [...DEMO_LOADS, ...HISTORY_LOADS.demo],
  other: [...OTHER_ROOM_LOADS, ...HISTORY_LOADS.other],
};

/** What a room gets on `today` (its own day): its loads, and in the demo room the Planner's week ahead (Phase 9, scripts/seed-data/planner.ts). */
export function loadsForRoom(room: RoomKey, today: string): readonly SeedLoad[] {
  return room === "demo" ? [...LOADS_BY_ROOM.demo, ...plannerLoads(today)] : LOADS_BY_ROOM[room];
}

/** Who dispatches a load unless its data names someone: the room's dispatcher, else its owner. */
const DEFAULT_DISPATCHER: Record<RoomKey, string> = { demo: "dispatch@demo.tms.local", other: "owner@other.tms.local" };

/**
 * What a later step (telematics) needs of one seeded load, by customer
 * reference: its id, status, and the crew on it now (as the database holds
 * it, so a load the screens changed since is reported as it is).
 */
export type SeededLoad = { id: string; status: string; driverId: string | null; truckId: string | null; trailerId: string | null };

export type RoomLoads = { created: number; loads: Record<string, SeededLoad> };

/** Per room: how many loads this run created and every seeded load present, by customer reference. */
export type Loads = Record<RoomKey, RoomLoads>;

type Log = { created(what: string): void; note(what: string): void };
const silent: Log = { created: () => {}, note: () => {} };

type Row = Record<string, string | number | boolean | null>;

/** All rows of a room table with the given columns, page by page. */
async function roomRows(admin: SupabaseClient, table: string, columns: string, organizationId: string): Promise<Row[]> {
  return readAll<Row>(
    (from, to) => admin.from(table).select(columns).eq("organization_id", organizationId).order("id").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
  );
}

/** The room as the planner sees it, read from the database: live places, and who held which unit when. */
async function readFleet(admin: SupabaseClient, organizationId: string) {
  const [places, drivers, trucks, trailers, customers, history, hooks] = await Promise.all([
    roomRows(admin, "places", "id, name, lat, lng, timezone, archived_at", organizationId),
    roomRows(admin, "drivers", "id, driver_number, archived_at", organizationId),
    roomRows(admin, "trucks", "id, unit_number, archived_at", organizationId),
    roomRows(admin, "trailers", "id, unit_number, archived_at", organizationId),
    roomRows(admin, "customers", "id, name, status, archived_at", organizationId),
    roomRows(admin, "equipment_assignments", "id, driver_id, asset_type, truck_id, trailer_id, started_at, ended_at", organizationId),
    roomRows(admin, "truck_trailer_hooks", "id, truck_id, trailer_id, started_at, ended_at", organizationId),
  ]);
  const live = (rs: Row[]) => rs.filter((r) => r.archived_at === null);
  const byKey = (rs: Row[], key: string) => Object.fromEntries(live(rs).map((r) => [r[key] as string, r.id as string]));
  const ids = {
    places: byKey(places, "name"),
    drivers: byKey(drivers, "driver_number"),
    trucks: byKey(trucks, "unit_number"),
    trailers: byKey(trailers, "unit_number"),
    // A customer a dispatcher could pick: live and not do-not-use.
    customers: Object.fromEntries(live(customers).filter((c) => c.status !== "do_not_use").map((c) => [c.name as string, c.id as string])),
  };
  const driverNumber = Object.fromEntries(drivers.map((d) => [d.id as string, d.driver_number as string]));
  const truckUnit = Object.fromEntries(trucks.map((t) => [t.id as string, t.unit_number as string]));
  const trailerUnit = Object.fromEntries(trailers.map((t) => [t.id as string, t.unit_number as string]));
  const fleet: SeedFleet = {
    place: (name) => {
      const p = live(places).find((x) => x.name === name);
      return p ? { lat: p.lat === null ? null : Number(p.lat), lng: p.lng === null ? null : Number(p.lng), timezone: p.timezone as string } : null;
    },
    unitsHeld: (driver, from, to) => {
      const covers = (a: Row) => Date.parse(a.started_at as string) <= from.getTime() && (a.ended_at === null || Date.parse(a.ended_at as string) >= to.getTime());
      const h = history.find((a) => driverNumber[a.driver_id as string] === driver && a.asset_type === "truck" && covers(a));
      if (!h) return null;
      // The trailer is the one hooked to that truck over the whole period.
      const hook = hooks.find((x) => x.truck_id === h.truck_id && covers(x));
      return { truck: truckUnit[h.truck_id as string], trailer: hook ? trailerUnit[hook.trailer_id as string] : null };
    },
  };
  return { fleet, ids };
}

/**
 * Removes a load the seed started to write and could not finish: its events,
 * then the load (stops and charges go with it). Both deletes are checked; it
 * throws, naming the load's id, when the load is still there afterwards.
 */
async function undo(admin: SupabaseClient, organizationId: string, loadId: string): Promise<void> {
  const events = await admin.from("load_status_events").delete().eq("organization_id", organizationId).eq("load_id", loadId);
  const load = await admin.from("loads").delete().eq("organization_id", organizationId).eq("id", loadId).select("id");
  if (events.error || load.error || (load.data ?? []).length !== 1) {
    throw new Error(`the half-written load ${loadId} could not be removed and is left in the room without all its rows`);
  }
}

/** Ids among `loadIds` that have no stop at all. */
async function withoutStops(admin: SupabaseClient, organizationId: string, loadIds: string[]): Promise<Set<string>> {
  const withStops = new Set<string>();
  for (let i = 0; i < loadIds.length; i += 100) {
    const rows = must(
      await admin.from("load_stops").select("load_id").eq("organization_id", organizationId).in("load_id", loadIds.slice(i, i + 100)).eq("sequence", 1),
      "stops of the seeded loads",
    ) as { load_id: string }[];
    for (const r of rows) withStops.add(r.load_id);
  }
  return new Set(loadIds.filter((id) => !withStops.has(id)));
}

/**
 * Writes one planned load; returns its id. Also used by the telematics step
 * for its three live loads (scripts/seed-steps/telematics.ts).
 */
export async function writeLoad(
  admin: SupabaseClient,
  organizationId: string,
  p: PlannedLoad,
  ref: { customer: string; driver: string | null; coDriver?: string | null; truck: string | null; trailer: string | null; dispatcher: string | null; salesRep?: string | null; places: string[]; type: string; commodity: string | null; weight: number | null; notes: string | null },
): Promise<string> {
  const made = must(
    await admin
      .from("loads")
      .insert({
        organization_id: organizationId,
        customer_id: ref.customer,
        customer_ref: p.ref,
        status: p.status,
        billing_status: p.billing,
        load_type: ref.type,
        dispatcher_member_id: ref.dispatcher,
        sales_rep_member_id: ref.salesRep ?? null,
        driver_id: ref.driver,
        co_driver_id: ref.coDriver ?? null, // dispatchers (2026-11-30): the team's second driver
        truck_id: ref.truck,
        trailer_id: ref.trailer,
        commodity: ref.commodity,
        weight_lb: ref.weight,
        loaded_mi: p.loadedMi,
        empty_mi: p.emptyMi,
        loaded_mi_estimated: p.loadedMi !== null,
        empty_mi_estimated: p.emptyMi !== null,
        notes: ref.notes,
        delivered_at: p.deliveredAt,
        cancelled_at: p.cancelledAt,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      })
      .select("id, status")
      .single(),
    `create load ${p.ref}`,
  ) as { id: string; status: string };
  try {
    if (made.status !== p.status) throw new Error(`the database made it ${made.status}, not ${p.status}`);
    const stops = must(
      await admin
        .from("load_stops")
        .insert(
          p.stops.map((s, i) => ({
            organization_id: organizationId,
            load_id: made.id,
            sequence: i + 1,
            stop_type: s.type,
            place_id: ref.places[i],
            appointment_start: s.start,
            appointment_end: s.end,
            arrived_at: s.arrivedAt,
            departed_at: s.departedAt,
            fcfs: s.fcfs === true,
            reference: s.reference,
            notes: s.notes,
            created_at: p.createdAt,
            updated_at: p.updatedAt,
          })),
        )
        .select("id, sequence"),
      "stops",
    ) as { id: string; sequence: number }[];
    const stopId = (i: number | null) => (i === null ? null : stops.find((s) => s.sequence === i + 1)!.id);
    must(
      await admin.from("load_charges").insert(
        p.charges.map((c) => ({
          organization_id: organizationId,
          load_id: made.id,
          // Explicit: rows inserted together must not rely on the numbering trigger.
          sequence: c.sequence,
          kind: c.kind,
          amount_cents: c.cents,
          description: c.description,
          created_at: p.createdAt,
          updated_at: p.createdAt,
        })),
      ),
      "charges",
    );
    must(
      await admin.from("load_status_events").insert(
        p.events.map((e) => ({
          organization_id: organizationId,
          load_id: made.id,
          field: e.field,
          from_status: e.from,
          to_status: e.to,
          stop_id: stopId(e.stop),
          occurred_at: e.occurredAt,
          recorded_at: e.recordedAt,
          actor_id: null,
          source: "manual",
          note: e.note,
          created_at: e.recordedAt,
        })),
      ),
      "history",
    );
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    try {
      await undo(admin, organizationId, made.id);
    } catch (cleanup) {
      throw new Error(`load ${p.ref}: ${why}; ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`);
    }
    throw new Error(`load ${p.ref}: ${why} (removed again)`);
  }
  return made.id;
}

/**
 * Seeds one room's loads. `today` is todayIn(tz) of the room; the planned
 * times are counted from it and kept at or before the moment of the run.
 * Existing references are never touched. Returns how many loads it created
 * (0 on a second run) and every seeded load present, by reference.
 */
export async function seedLoads(
  admin: SupabaseClient,
  organizationId: string,
  loads: readonly SeedLoad[],
  today: string,
  tz: string,
  log: Log = silent,
  defaultDispatcher: string | null = null,
): Promise<RoomLoads> {
  const refs = loads.map((l) => l.ref);
  type Existing = { id: string; customer_ref: string; status: string; driver_id: string | null; truck_id: string | null; trailer_id: string | null; created_at: string };
  // By a hundred references at a time (the history has a few hundred: one request would make a very long URL).
  const existing = async () => {
    const out: Existing[] = [];
    for (let i = 0; i < refs.length; i += 100) {
      out.push(
        ...(must(
          await admin
            .from("loads")
            .select("id, customer_ref, status, driver_id, truck_id, trailer_id, created_at")
            .eq("organization_id", organizationId)
            .in("customer_ref", refs.slice(i, i + 100))
            .order("created_at")
            .order("id"),
          "existing loads",
        ) as Existing[]),
      );
    }
    // Oldest first over all the chunks (the oldest row with a reference is the seeded one).
    return out.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
  };
  const found = await existing();
  // A load without stops is the seed's own half-written leftover (no screen can
  // save one): it does not count as seeded; it is removed and written again.
  const stopless = await withoutStops(admin, organizationId, found.map((l) => l.id));
  for (const id of stopless) {
    await undo(admin, organizationId, id);
    log.note(`removed a half-written load (${found.find((l) => l.id === id)!.customer_ref}) left by an earlier run`);
  }
  const before = found.filter((l) => !stopless.has(l.id));
  const have = new Set(before.map((l) => l.customer_ref));
  const missing = loads.filter((l) => !have.has(l.ref));
  // A room with none of these loads yet must get every one: a skip there is a seed error, not a note.
  const freshRoom = before.length === 0;
  const skip = (what: string) => {
    if (freshRoom) throw new Error(`${what} (in a room that had none of the seed's loads)`);
    log.note(what);
  };

  let created = 0;
  if (missing.length > 0) {
    const { fleet, ids } = await readFleet(admin, organizationId);
    const members = new Map<string, string | null>();
    const memberId = async (email: string | null) => {
      if (email === null) return null;
      if (!members.has(email)) {
        members.set(
          email,
          await memberIdByEmail(admin, organizationId, email).catch(() => {
            log.note(`${email} is not a member of the room: its loads are written without that dispatcher or sales rep`);
            return null;
          }),
        );
      }
      return members.get(email)!;
    };
    // A load the room can no longer carry (a place archived since, a driver without a truck) is skipped, not thrown.
    const now = new Date();
    const plannable = loads.filter((l) => {
      try {
        planLoad(l, today, tz, now, fleet);
        return true;
      } catch (err) {
        if (!have.has(l.ref)) skip(`skipped load ${l.ref}: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    });
    // Planned over the whole data (empty miles follow each truck's earlier loads), written in booking order.
    const plans = planRoom(plannable, today, tz, now, fleet).filter((p) => !have.has(p.ref));
    for (const p of plans) {
      const l = loads.find((x) => x.ref === p.ref)!;
      const gone = [
        ids.customers[l.customer] ? null : `customer ${l.customer}`,
        ...l.stops.map((s) => (ids.places[s.place] ? null : `place ${s.place}`)),
        l.driver === null || ids.drivers[l.driver] ? null : `driver ${l.driver}`,
        !l.coDriver || ids.drivers[l.coDriver] ? null : `driver ${l.coDriver}`,
        p.truck === null || ids.trucks[p.truck] ? null : `truck ${p.truck}`,
        p.trailer === null || ids.trailers[p.trailer] ? null : `trailer ${p.trailer}`,
      ].filter((x): x is string => x !== null);
      if (gone.length > 0) {
        skip(`skipped load ${p.ref}: ${gone.join(", ")} is not available (archived or do not use)`);
        continue;
      }
      await writeLoad(admin, organizationId, p, {
        customer: ids.customers[l.customer],
        driver: l.driver === null ? null : ids.drivers[l.driver],
        coDriver: l.coDriver ? ids.drivers[l.coDriver] : null,
        truck: p.truck === null ? null : ids.trucks[p.truck],
        trailer: p.trailer === null ? null : ids.trailers[p.trailer],
        dispatcher: await memberId(l.dispatcher ?? defaultDispatcher),
        // Stats charts (Phase 6b): the customer's sales rep, if the demo names one.
        salesRep: await memberId(SALES_REP_BY_CUSTOMER[l.customer] ?? null),
        places: l.stops.map((s) => ids.places[s.place]),
        type: l.type,
        commodity: l.commodity ?? null,
        weight: l.weightLb ?? null,
        notes: l.notes ?? null,
      });
      created++;
    }
    if (created > 0) log.created(`${created} load${created === 1 ? "" : "s"}`);
  }

  const out: Record<string, SeededLoad> = {};
  for (const l of created > 0 ? await existing() : before) {
    if (out[l.customer_ref]) continue; // the oldest row with that reference is the seeded one
    out[l.customer_ref] = { id: l.id, status: l.status, driverId: l.driver_id, truckId: l.truck_id, trailerId: l.trailer_id };
  }
  return { created, loads: out };
}

/** Seeds both rooms after the master data; says per room how many loads it created. */
export async function seedLoadsStep(ctx: SeedContext, foundation: Foundation): Promise<Loads> {
  const out = {} as Loads;
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    const log: Log = { created: (what) => ctx.created(`${what} in ${name}`), note: (what) => console.log(`  ${what} in ${name}`) };
    const today = todayIn(room.timezone);
    out[room.key] = await seedLoads(ctx.svc, id, loadsForRoom(room.key, today), today, room.timezone, log, DEFAULT_DISPATCHER[room.key]);
    console.log(`  ${name} loads: created ${out[room.key].created}`);
  }
  return out;
}
