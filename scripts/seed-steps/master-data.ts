// Seed step 2: master data (Phase 1). Trucks, trailers, teams, drivers, who
// holds which unit, customers and places of both demo rooms, exactly as
// scripts/seed-data/master-data.ts lists them.
//
// Every row goes through the screens' own parse*Form before it is written, so
// the seed can hold nothing a user could not have saved. Rows are matched by
// their natural key within the room (unit number, driver number, team,
// customer and place name); every read and write names the room.
//
// Idempotent, and it never overwrites: a row whose key already exists in the
// room (live or archived) is left exactly as it is, whatever someone changed
// in it. An archived seeded row is not brought back: the step says it kept it
// archived. A missing row is created. Equipment history is written only for a
// driver who has none at all, so a second run, or a run after people assigned
// and released units through the screens, adds nothing to it. Trailers are
// hooked to trucks (0054), not given to drivers: a truck's hook history is
// written only when the truck has no hook row at all, by the same rule.
//
// Equipment history rows are inserted directly with the service key, with
// explicit started_at / ended_at. assign_equipment() refuses a caller without
// a session, and the table's guard applies only to signed-in clients (0005).
// The database's exclusion constraints still forbid overlapping periods.
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCustomerForm } from "@/lib/customers/form";
import { parseDriverForm } from "@/lib/drivers/form";
import { todayIn } from "@/lib/format/datetime";
import type { ParseResult } from "@/lib/masterdata/form";
import { parsePlaceForm } from "@/lib/places/form";
import { parseTeamForm } from "@/lib/teams/form";
import { parseTrailerForm } from "@/lib/trailers/form";
import { parseTruckForm } from "@/lib/trucks/form";
import { readAll } from "@/lib/supabase/paged";
import { DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import {
  assignmentPeriods,
  hookPeriods,
  DEMO_MASTER_DATA,
  fleetOptionKey,
  formFields,
  OTHER_ROOM_MASTER_DATA,
  unitFormFields,
  type SeedFleetOption,
  type SeedMasterData,
} from "../seed-data/master-data";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

/** The data each room gets. */
export const MASTER_DATA_BY_ROOM: Record<RoomKey, SeedMasterData> = { demo: DEMO_MASTER_DATA, other: OTHER_ROOM_MASTER_DATA };

/**
 * Ids of the room's live rows by natural key, for later seed steps (loads,
 * telematics): trucks and trailers by unit number, drivers by driver number,
 * teams, customers and places by name. A seeded row someone archived is absent.
 */
export type MasterDataIds = {
  trucks: Record<string, string>;
  trailers: Record<string, string>;
  teams: Record<string, string>;
  drivers: Record<string, string>;
  customers: Record<string, string>;
  places: Record<string, string>;
};

export type RoomMasterData = { created: number; ids: MasterDataIds };

/** What later steps build on: per room, the ids of its master data. */
export type MasterData = Record<RoomKey, RoomMasterData>;

type Log = { created(what: string): void; note(what: string): void };

const silent: Log = { created: () => {}, note: () => {} };

type Keyed = { id: string; key: string; alt: string | null; archived_at: string | null };

/** How one entity's rows are matched: its natural key column, compared through `norm`, and optionally a second unique column. */
type Entity = {
  table: string;
  keyColumn: string;
  label: string;
  /** How the database compares the key (teams: lower(name)). Default: as stored. */
  norm?: (k: string) => string;
  /** A second column the database keeps unique (customers: the MC number), and how it compares. */
  alt?: { column: string; norm: (v: string) => string | null };
};

/** All rows of one table in the room, as (id, natural key, second key, archived_at). */
async function existing(admin: SupabaseClient, entity: Entity, organizationId: string): Promise<Keyed[]> {
  const columns: string = `id, ${entity.keyColumn}, archived_at${entity.alt ? `, ${entity.alt.column}` : ""}`;
  const rows = await readAll<Record<string, string | null>>(
    (from, to) => admin.from(entity.table).select(columns).eq("organization_id", organizationId).order("id").range(from, to) as unknown as PromiseLike<{ data: Record<string, string | null>[] | null; error: { message: string } | null }>,
  );
  const norm = entity.norm ?? ((k: string) => k);
  return rows.map((r) => {
    const altValue = entity.alt ? (r[entity.alt.column] as string | null) : null;
    return { id: r.id as string, key: norm(r[entity.keyColumn] as string), alt: altValue === null || !entity.alt ? null : entity.alt.norm(altValue), archived_at: r.archived_at };
  });
}

function parsed(r: ParseResult, what: string): Record<string, unknown> {
  if (!r.ok) throw new Error(`seed data for ${what} does not pass its form: ${JSON.stringify(r.fieldErrors)}`);
  return r.value;
}

/**
 * Creates the missing rows of one entity. `rows` are the seed rows with their
 * natural key (as stored), an optional second key (the MC number of a
 * customer) and a builder of the parsed insert. A row matches an existing one
 * by its key as the database compares it, or by the second key: a seeded
 * customer someone renamed is still found by its MC number. A row the
 * database still refuses as a duplicate (23505: someone made one meanwhile
 * under another key) is skipped with a note, never thrown, so a room is never
 * left half-seeded. Returns the ids of live rows by the seed's key and the
 * number created.
 */
async function upsertByKey(
  admin: SupabaseClient,
  organizationId: string,
  entity: Entity,
  rows: { key: string; alt?: string | null; build: () => Record<string, unknown> }[],
  log: Log,
): Promise<{ ids: Record<string, string>; created: number }> {
  const found = await existing(admin, entity, organizationId);
  const norm = entity.norm ?? ((k: string) => k);
  const ids: Record<string, string> = {};
  const toInsert: { key: string; row: Record<string, unknown> }[] = [];
  for (const row of rows) {
    const k = norm(row.key);
    const alt = row.alt ?? null;
    const match = found.find((f) => f.key === k && f.archived_at === null) ?? (alt === null ? undefined : found.find((f) => f.alt === alt && f.archived_at === null));
    if (match) {
      ids[row.key] = match.id;
      continue;
    }
    if (found.some((f) => f.key === k || (alt !== null && f.alt === alt))) {
      log.note(`kept ${entity.label} ${row.key} archived (archived rows are not restored)`);
      continue;
    }
    toInsert.push({ key: row.key, row: { ...row.build(), organization_id: organizationId } });
  }
  if (toInsert.length === 0) return { ids, created: 0 };
  const made: string[] = [];
  const insert = async (batch: typeof toInsert) => {
    const res = await admin.from(entity.table).insert(batch.map((b) => b.row)).select(`id, ${entity.keyColumn}`);
    return res as unknown as { data: Record<string, string>[] | null; error: { code?: string; message: string } | null };
  };
  const all = await insert(toInsert);
  if (!all.error) {
    for (const m of all.data ?? []) {
      const seedKey = toInsert.find((b) => norm(b.key) === norm(m[entity.keyColumn]))?.key ?? m[entity.keyColumn];
      ids[seedKey] = m.id;
      made.push(seedKey);
    }
  } else if (all.error.code === "23505") {
    // One row clashes with something written meanwhile: insert them one by one and skip the clashing ones.
    for (const b of toInsert) {
      const one = await insert([b]);
      if (one.error?.code === "23505") {
        log.note(`left ${entity.label} ${b.key} out: the room already has one with the same unique value`);
        continue;
      }
      if (one.error) throw new Error(`create ${entity.label} ${b.key}: ${one.error.message}`);
      ids[b.key] = one.data![0].id;
      made.push(b.key);
    }
  } else {
    throw new Error(`create ${entity.label}s: ${all.error.message}`);
  }
  if (made.length > 0) log.created(`${made.length} ${entity.label}${made.length === 1 ? "" : "s"} (${made.join(", ")})`);
  return { ids, created: made.length };
}

/**
 * The room's own fleet names (0032), matched by kind and label as the database
 * keeps them unique (fleet_options_label_active_key: lower(label) per kind
 * among live ones): a live match is used, an archived one is kept archived
 * (its units get their preset), a missing one is created. Returns the live
 * ids by fleetOptionKey and the number created.
 */
async function seedFleetOptions(admin: SupabaseClient, organizationId: string, options: readonly SeedFleetOption[], log: Log): Promise<{ ids: Record<string, string>; created: number }> {
  const ids: Record<string, string> = {};
  if (options.length === 0) return { ids, created: 0 };
  type Row = { id: string; kind: SeedFleetOption["kind"]; label: string; archived_at: string | null };
  const found = await readAll<Row>(
    (from, to) =>
      admin.from("fleet_options").select("id, kind, label, archived_at").eq("organization_id", organizationId).order("id").range(from, to) as unknown as PromiseLike<{
        data: Row[] | null;
        error: { message: string } | null;
      }>,
  );
  const made: string[] = [];
  for (const o of options) {
    const key = fleetOptionKey(o.kind, o.label);
    const same = found.filter((f) => fleetOptionKey(f.kind, f.label) === key);
    const live = same.find((f) => f.archived_at === null);
    if (live) {
      ids[key] = live.id;
      continue;
    }
    if (same.length > 0) {
      log.note(`kept fleet list name ${o.label} archived (archived rows are not restored)`);
      continue;
    }
    const row = must(await admin.from("fleet_options").insert({ organization_id: organizationId, kind: o.kind, label: o.label }).select("id").single(), `create fleet list name ${o.label}`) as {
      id: string;
    };
    ids[key] = row.id;
    made.push(o.label);
  }
  if (made.length > 0) log.created(`${made.length} fleet list name${made.length === 1 ? "" : "s"} (${made.join(", ")})`);
  return { ids, created: made.length };
}

/** An MC number as the database keeps it unique: digits, leading zeros dropped (customers_mc_number_key on ltrim(mc_number, '0')). */
function mcKey(v: string): string | null {
  const digits = v.replace(/\D/g, "").replace(/^0+/, "");
  return digits === "" ? null : digits;
}

/** The membership id of the account `email` in the room; never creates one. */
export async function memberIdByEmail(admin: SupabaseClient, organizationId: string, email: string): Promise<string> {
  const uid = must(await admin.rpc("auth_user_by_email", { p_email: email }), `look up ${email}`) as string | null;
  if (!uid) throw new Error(`no account ${email}: run the foundation step first`);
  const m = must(
    await admin.from("organization_members").select("id").eq("organization_id", organizationId).eq("user_id", uid).maybeSingle(),
    `membership of ${email}`,
  ) as { id: string } | null;
  if (!m) throw new Error(`${email} is not a member of room ${organizationId}`);
  return m.id;
}

/**
 * Seeds one room's master data. `today` is todayIn(room tz): expiry and hire
 * dates are counted from it. Rows go through the parse*Form functions first;
 * existing rows (by natural key, live or archived) are never changed. Returns
 * how many rows it created (0 on a second run) and the live ids by key.
 */
export async function seedMasterData(
  admin: SupabaseClient,
  organizationId: string,
  data: SeedMasterData,
  today: string,
  log: Log = silent,
): Promise<RoomMasterData> {
  let created = 0;
  const run = async (entity: Entity, rows: { key: string; alt?: string | null; build: () => Record<string, unknown> }[]) => {
    const r = await upsertByKey(admin, organizationId, entity, rows, log);
    created += r.created;
    return r.ids;
  };
  const code = (s: string) => s.trim().toUpperCase();

  // The room's own fleet names (0032) first: the units below name them.
  const fleet = await seedFleetOptions(admin, organizationId, data.fleetOptions ?? [], log);
  created += fleet.created;
  const own = fleet.ids;
  const trucks = await run(
    { table: "trucks", keyColumn: "unit_number", label: "truck" },
    data.trucks.map((t) => ({ key: code(t.unit_number), build: () => parsed(parseTruckForm(unitFormFields(t, today, own), today), `truck ${t.unit_number}`) })),
  );
  const trailers = await run(
    { table: "trailers", keyColumn: "unit_number", label: "trailer" },
    data.trailers.map((t) => ({ key: code(t.unit_number), build: () => parsed(parseTrailerForm(unitFormFields(t, today, own), today), `trailer ${t.unit_number}`) })),
  );

  const members = new Map<string, string>();
  const memberId = async (email: string) => {
    if (!members.has(email)) members.set(email, await memberIdByEmail(admin, organizationId, email));
    return members.get(email)!;
  };
  for (const e of new Set([...data.teams.map((t) => t.managerEmail), ...data.drivers.map((x) => x.fleetManagerEmail)])) if (e) await memberId(e);

  const teams = await run(
    { table: "teams", keyColumn: "name", label: "team", norm: (k) => k.toLowerCase() },
    data.teams.map((t) => ({
      key: t.name,
      build: () => parsed(parseTeamForm({ name: t.name, manager_member_id: t.managerEmail ? members.get(t.managerEmail)! : "" }), `team ${t.name}`),
    })),
  );
  const drivers = await run(
    { table: "drivers", keyColumn: "driver_number", label: "driver" },
    data.drivers.map((x) => ({
      key: code(x.fields.driver_number),
      build: () =>
        parsed(
          parseDriverForm({
            ...formFields(x.fields, today),
            // A team someone archived is not pointed at again: the driver starts without one.
            team_id: (x.team && teams[x.team]) || "",
            fleet_manager_member_id: x.fleetManagerEmail ? members.get(x.fleetManagerEmail)! : "",
          }, today),
          `driver ${x.fields.driver_number}`,
        ),
    })),
  );

  created += await seedAssignments(admin, organizationId, data, { trucks, trailers, drivers }, log);
  created += await seedHooks(admin, organizationId, data, { trucks, trailers }, log);

  const customers = await run(
    { table: "customers", keyColumn: "name", label: "customer", alt: { column: "mc_number", norm: mcKey } },
    data.customers.map((c) => ({ key: c.name, alt: c.mc_number ? mcKey(c.mc_number) : null, build: () => parsed(parseCustomerForm(formFields(c, today)), `customer ${c.name}`) })),
  );
  const places = await run(
    { table: "places", keyColumn: "name", label: "place" },
    data.places.map((p) => ({ key: p.name, build: () => parsed(parsePlaceForm(formFields(p, today)), `place ${p.name}`) })),
  );

  created += await seedHomeYards(admin, organizationId, data, log);

  return { created, ids: { trucks, trailers, teams, drivers, customers, places } };
}

/**
 * Home yards of the listed trailers, after the places exist. Only where the
 * trailer has none yet and the named place is a live yard of the room; any
 * other trailer is skipped (never overwritten, never an error).
 */
export async function seedHomeYards(admin: SupabaseClient, organizationId: string, data: SeedMasterData, log: Log = silent): Promise<number> {
  const wanted = data.trailers.filter((t) => t.home_yard);
  if (wanted.length === 0) return 0;
  const yards = must(
    await admin
      .from("places")
      .select("id, name")
      .eq("organization_id", organizationId)
      .eq("zone_kind", "yard")
      .is("archived_at", null)
      .in("name", [...new Set(wanted.map((t) => t.home_yard!))]),
    "yards of the home yards",
  ) as { id: string; name: string }[];
  const yardId = new Map(yards.map((y) => [y.name, y.id]));
  const units = must(
    await admin
      .from("trailers")
      .select("id, unit_number, home_place_id")
      .eq("organization_id", organizationId)
      .in("unit_number", wanted.map((t) => t.unit_number.trim().toUpperCase())),
    "trailers of the home yards",
  ) as { id: string; unit_number: string; home_place_id: string | null }[];
  let set = 0;
  for (const t of wanted) {
    const unit = units.find((u) => u.unit_number === t.unit_number.trim().toUpperCase());
    const yard = yardId.get(t.home_yard!);
    if (!unit || unit.home_place_id !== null || !yard) {
      log.note(`left the home yard of trailer ${t.unit_number} alone`);
      continue;
    }
    const rows = must(
      await admin.from("trailers").update({ home_place_id: yard }).eq("organization_id", organizationId).eq("id", unit.id).is("home_place_id", null).select("id"),
      `home yard of trailer ${t.unit_number}`,
    ) as { id: string }[];
    // 0 rows: someone set it meanwhile; leave it.
    set += rows.length;
  }
  if (set > 0) log.created(`${set} trailer home yard${set === 1 ? "" : "s"}`);
  return set;
}

/**
 * Equipment history for drivers who have none. Open rows only for a driver
 * who is active now and a live unit; a period that clashes with what the
 * screens wrote meanwhile (the database's exclusion constraints) leaves that
 * driver's history alone, with a note.
 */
async function seedAssignments(
  admin: SupabaseClient,
  organizationId: string,
  data: SeedMasterData,
  ids: Pick<MasterDataIds, "trucks" | "trailers" | "drivers">,
  log: Log,
): Promise<number> {
  if (data.assignments.length === 0) return 0;
  const driverIds = [...new Set(data.assignments.map((a) => ids.drivers[a.driverNumber]).filter(Boolean))];
  if (driverIds.length === 0) return 0;
  const state = must(
    await admin.from("drivers").select("id, status, archived_at").eq("organization_id", organizationId).in("id", driverIds),
    "drivers of the history",
  ) as { id: string; status: string; archived_at: string | null }[];
  const withHistory = new Set(
    (must(
      await admin.from("equipment_assignments").select("driver_id").eq("organization_id", organizationId).in("driver_id", driverIds),
      "existing history",
    ) as { driver_id: string }[]).map((r) => r.driver_id),
  );

  // One clock for the whole history: offsets of 0 are this moment, never later.
  const periods = assignmentPeriods(data.assignments, new Date());
  let created = 0;
  for (const driverNumber of [...new Set(data.assignments.map((a) => a.driverNumber))]) {
    const driverId = ids.drivers[driverNumber];
    const driver = state.find((s) => s.id === driverId);
    if (!driverId || !driver || withHistory.has(driverId)) continue;
    const canHold = driver.status === "active" && driver.archived_at === null;
    const rows = periods
      .filter((p) => p.driverNumber === driverNumber)
      .flatMap((p) => {
        const unitId = (p.assetType === "truck" ? ids.trucks : ids.trailers)[p.unitNumber];
        if (!unitId || (p.endedAt === null && !canHold)) return [];
        return [
          {
            organization_id: organizationId,
            driver_id: driverId,
            asset_type: p.assetType,
            truck_id: p.assetType === "truck" ? unitId : null,
            trailer_id: p.assetType === "trailer" ? unitId : null,
            seat: p.seat ?? "primary",
            started_at: p.startedAt.toISOString(),
            ended_at: p.endedAt?.toISOString() ?? null,
          },
        ];
      });
    if (rows.length === 0) continue;
    const res = await admin.from("equipment_assignments").insert(rows).select("id");
    if (res.error) {
      // 23P01: a period overlaps one written through the screens; 23505: a unit someone else holds now.
      if (res.error.code === "23P01" || res.error.code === "23505") {
        log.note(`left the equipment history of ${driverNumber} alone: it would overlap what is recorded now`);
        continue;
      }
      throw new Error(`equipment history of ${driverNumber}: ${res.error.message}`);
    }
    created += rows.length;
    log.created(`${rows.length} equipment history row${rows.length === 1 ? "" : "s"} of ${driverNumber}`);
  }
  return created;
}

/**
 * Trailer hooks for trucks that have none. A truck with any hook row (seeded
 * before, or hooked through the screens) is left alone; a trailer someone
 * hooked meanwhile (unique violation) leaves that truck's history alone, with a note.
 */
async function seedHooks(
  admin: SupabaseClient,
  organizationId: string,
  data: SeedMasterData,
  ids: Pick<MasterDataIds, "trucks" | "trailers">,
  log: Log,
): Promise<number> {
  if (data.hooks.length === 0) return 0;
  const truckIds = [...new Set(data.hooks.map((h) => ids.trucks[h.truckUnit]).filter(Boolean))];
  if (truckIds.length === 0) return 0;
  // Page by page: the hook history grows with every trailer change, past the 1000-row cap of one request.
  const hooked = new Set(
    (
      await readAll<{ truck_id: string }>(
        (from, to) =>
          admin.from("truck_trailer_hooks").select("truck_id").eq("organization_id", organizationId).in("truck_id", truckIds).order("id").range(from, to) as unknown as PromiseLike<{
            data: { truck_id: string }[] | null;
            error: { message: string } | null;
          }>,
      )
    ).map((r) => r.truck_id),
  );

  // One clock for all hooks: offsets of 0 are this moment, never later.
  const periods = hookPeriods(data.hooks, new Date());
  let created = 0;
  for (const truckUnit of [...new Set(data.hooks.map((h) => h.truckUnit))]) {
    const truckId = ids.trucks[truckUnit];
    if (!truckId || hooked.has(truckId)) continue;
    const rows = periods
      .filter((p) => p.truckUnit === truckUnit)
      .flatMap((p) => {
        const trailerId = ids.trailers[p.trailerUnit];
        if (!trailerId) return [];
        return [{ organization_id: organizationId, truck_id: truckId, trailer_id: trailerId, started_at: p.startedAt.toISOString(), ended_at: p.endedAt?.toISOString() ?? null }];
      });
    if (rows.length === 0) continue;
    const res = await admin.from("truck_trailer_hooks").insert(rows).select("id");
    if (res.error) {
      // 23505: a trailer (or truck) someone hooked meanwhile.
      if (res.error.code === "23505") {
        log.note(`left the trailer hooks of truck ${truckUnit} alone: a trailer is hooked elsewhere now`);
        continue;
      }
      throw new Error(`trailer hooks of truck ${truckUnit}: ${res.error.message}`);
    }
    created += rows.length;
    log.created(`${rows.length} trailer hook row${rows.length === 1 ? "" : "s"} of truck ${truckUnit}`);
  }
  return created;
}

/** Seeds both rooms after the foundation; says per room how many rows it created. */
export async function seedMasterDataStep(ctx: SeedContext, foundation: Foundation): Promise<MasterData> {
  const out = {} as MasterData;
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    const log: Log = { created: (what) => ctx.created(`${what} in ${name}`), note: (what) => console.log(`  ${what} in ${name}`) };
    out[room.key] = await seedMasterData(ctx.svc, id, MASTER_DATA_BY_ROOM[room.key], todayIn(room.timezone), log);
    console.log(`  ${name} master data: created ${out[room.key].created}`);
  }
  return out;
}
