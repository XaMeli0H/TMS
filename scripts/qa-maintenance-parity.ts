// Parity of the repair order rule (Phase 8): the same scenarios through the
// pure TypeScript functions (src/lib/maintenance/status-machine.ts: advance,
// stepBack, cancel, isOpenRepair, openRepairOf, plannedDayError) and the
// database (migration 0013: repair_order_advance, repair_order_step_back,
// repair_order_cancel, unit_open_repair, guard_repair_order's planned day), compared after every step: the refusal code, and the
// state (status, planned day, completion day, both costs). Each step reads
// the repair order from the database, asks the TypeScript function what
// should happen, calls the SQL function, reads it again and compares.
//
// Runs against the LOCAL stack only (part of `npm run qa:rls`), in a throwaway
// room it deletes afterwards. Prints one line per difference and a summary.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../src/lib/accounting/dates";
import { todayIn } from "../src/lib/format/datetime";
import { advance, cancel, isOpenRepair, openRepairOf, plannedDayError, stepBack, type Completion, type MachineRepair } from "../src/lib/maintenance/status-machine";
import type { RepairStatus, RepairUrgency } from "../src/types/database";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!URL_ || !PUBLISHABLE || !SERVICE) {
  console.error("qa:maintenance-parity needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY (npm run env:local).");
  process.exit(1);
}
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa:maintenance-parity refuses to run against ${host}: only localhost or 127.0.0.1.`);
  process.exit(1);
}

const PREFIX = "qa-mparity";
const RUN = randomBytes(4).toString("hex");
const TZ = "America/Chicago";
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc = createClient(URL_, SERVICE, opts);

type Row = MachineRepair & { id: string; ro_number: string; updated_at: string };
type Res = { error: { code?: string; message: string } | null };

let comparisons = 0;
let scenarios = 0;
const differences: string[] = [];

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}

const read = async (id: string): Promise<Row> =>
  must(await svc.from("repair_orders").select("id, ro_number, status, urgency, reported_on, scheduled_on, completed_on, parts_cents, labor_cents, updated_at").eq("id", id).single(), "read repair order") as Row;

/** The comparable state. */
const shape = (r: MachineRepair) => JSON.stringify([r.status, r.scheduled_on, r.completed_on, r.parts_cents, r.labor_cents]);

function compare(label: string, want: { ok: true; repair: MachineRepair } | { ok: false; code: string }, res: Res, before: Row, after: Row) {
  comparisons++;
  const got = res.error ? res.error.message : null;
  const code = want.ok ? null : want.code;
  if (got !== code) differences.push(`${label}: TypeScript says ${code ?? "ok"}, SQL says ${got ?? "ok"}`);
  const expected = want.ok ? want.repair : before;
  if (shape(expected) !== shape(after)) differences.push(`${label}: state differs\n  ts  ${shape(expected)}\n  sql ${shape(after)}`);
}

async function main(db: SupabaseClient, org: string, newTruck: () => Promise<string>) {
  const today = todayIn(TZ);
  const create = async (truck: string, row: Partial<Record<string, unknown>> = {}) =>
    (must(await db.from("repair_orders").insert({ organization_id: org, unit_type: "truck", truck_id: truck, problem: "Parity", reported_on: addDays(today, -3), ...row }).select("id").single(), "create") as { id: string }).id;
  const doAdvance = async (label: string, id: string, input: Completion = {}) => {
    scenarios++;
    const before = await read(id);
    const want = advance(before, input, today);
    const res = (await db.rpc("repair_order_advance", {
      p_org: org, p_id: id, p_expected_updated_at: before.updated_at,
      p_completed_on: input.completed_on ?? null, p_parts_cents: input.parts_cents ?? null, p_labor_cents: input.labor_cents ?? null,
    })) as Res;
    compare(label, want, res, before, await read(id));
  };
  const doBack = async (label: string, id: string, note: string | null) => {
    scenarios++;
    const before = await read(id);
    const want = stepBack(before, note);
    const res = (await db.rpc("repair_order_step_back", { p_org: org, p_id: id, p_expected_updated_at: before.updated_at, p_note: note })) as Res;
    compare(label, want, res, before, await read(id));
  };
  const doCancel = async (label: string, id: string, note: string | null) => {
    scenarios++;
    const before = await read(id);
    const want = cancel(before, note);
    const res = (await db.rpc("repair_order_cancel", { p_org: org, p_id: id, p_expected_updated_at: before.updated_at, p_note: note })) as Res;
    compare(label, want, res, before, await read(id));
  };
  const edit = async (id: string, patch: Record<string, unknown>) => must(await db.from("repair_orders").update(patch).eq("organization_id", org).eq("id", id).select("id"), "edit");

  // The whole walk, every refusal on the way.
  const truck = await newTruck();
  const a = await create(truck);
  await doBack("reported: step back", a, "x");
  await doAdvance("reported without a planned day: schedule", a);
  await edit(a, { scheduled_on: today });
  await doAdvance("reported: schedule", a);
  await doBack("scheduled: step back without a note", a, "  ");
  await doBack("scheduled: step back with a note too long", a, "n".repeat(501));
  await doBack("scheduled: step back with 500 characters", a, "n".repeat(500));
  await doAdvance("reported again: schedule", a);
  await doAdvance("scheduled: start service", a, { completed_on: today });
  await doAdvance("in service: complete without a day", a, { parts_cents: 1, labor_cents: 1 });
  await doAdvance("in service: complete tomorrow", a, { completed_on: addDays(today, 1), parts_cents: 1, labor_cents: 1 });
  await doAdvance("in service: complete before the report", a, { completed_on: addDays(today, -4), parts_cents: 1, labor_cents: 1 });
  await doAdvance("in service: complete without costs", a, { completed_on: today });
  await edit(a, { parts_cents: 5_000 });
  await doAdvance("in service: complete with the stored parts, no labor", a, { completed_on: today });
  await doAdvance("in service: complete with a negative labor", a, { completed_on: today, labor_cents: -1 });
  await doAdvance("in service: complete on the reported day, labor zero", a, { completed_on: addDays(today, -3), labor_cents: 0 });
  await doAdvance("completed: advance", a);
  await doCancel("completed: cancel", a, null);
  await doBack("completed: step back", a, "Invoice was wrong");
  await doCancel("in service: cancel with a note too long", a, "c".repeat(501));
  await doCancel("in service: cancel", a, "Unit sold");
  await doAdvance("cancelled: advance", a);
  await doBack("cancelled: step back", a, "x");
  await doCancel("cancelled: cancel", a, null);
  const b = await create(truck, { scheduled_on: today });
  await doCancel("reported: cancel without a note", b, null);

  // The planned day against the reported day (fix wave 1115, item 4): a new
  // repair order and an edit of either day, the refusal code and the stored days.
  const days = async (label: string, write: () => PromiseLike<Res>, want: { reported_on: string; scheduled_on: string | null }, id: string | null) => {
    scenarios++;
    comparisons++;
    const before = id ? await read(id) : null;
    const res = await write();
    const code = plannedDayError(want);
    const got = res.error ? res.error.message : null;
    if (got !== code) differences.push(`${label}: TypeScript says ${code ?? "ok"}, SQL says ${got ?? "ok"}`);
    if (before && code) {
      const after = await read(id!);
      if (after.reported_on !== before.reported_on || after.scheduled_on !== before.scheduled_on) differences.push(`${label}: a refused edit changed the days`);
    }
  };
  const insert = (row: { reported_on: string; scheduled_on: string | null }) => () =>
    db.from("repair_orders").insert({ organization_id: org, unit_type: "truck", truck_id: truck, problem: "Parity", ...row }).select("id") as unknown as PromiseLike<Res>;
  for (const [label, row] of [
    ["new: planned the day before the report", { reported_on: addDays(today, -3), scheduled_on: addDays(today, -4) }],
    ["new: planned on the reported day", { reported_on: addDays(today, -3), scheduled_on: addDays(today, -3) }],
    ["new: planned after the report", { reported_on: addDays(today, -3), scheduled_on: today }],
    ["new: no planned day", { reported_on: addDays(today, -3), scheduled_on: null }],
  ] as const) {
    await days(label, insert(row), row, null);
  }
  const c = await create(truck, { scheduled_on: addDays(today, -2) });
  const patch = (p: Record<string, unknown>) => () => db.from("repair_orders").update(p).eq("organization_id", org).eq("id", c).select("id") as unknown as PromiseLike<Res>;
  await days("edit: planned day moved before the report", patch({ scheduled_on: addDays(today, -4) }), { reported_on: addDays(today, -3), scheduled_on: addDays(today, -4) }, c);
  await days("edit: reported day moved after the planned day", patch({ reported_on: addDays(today, -1) }), { reported_on: addDays(today, -1), scheduled_on: addDays(today, -2) }, c);
  await days("edit: both days moved together", patch({ reported_on: addDays(today, -1), scheduled_on: today }), { reported_on: addDays(today, -1), scheduled_on: today }, c);

  // The open repair: every state and urgency, one truck each; then which one a truck with several shows.
  const STATES: RepairStatus[] = ["reported", "scheduled", "in_service", "completed", "cancelled"];
  const URGENCIES: RepairUrgency[] = ["low", "normal", "urgent"];
  const walk = async (id: string, to: RepairStatus) => {
    const steps: Record<RepairStatus, number> = { reported: 0, scheduled: 1, in_service: 2, completed: 3, cancelled: 0 };
    for (let i = 0; i < steps[to]; i++) {
      const r = await read(id);
      must(await db.rpc("repair_order_advance", { p_org: org, p_id: id, p_expected_updated_at: r.updated_at, p_completed_on: today, p_parts_cents: 0, p_labor_cents: 0 }), `walk to ${to}`);
    }
    if (to === "cancelled") {
      const r = await read(id);
      must(await db.rpc("repair_order_cancel", { p_org: org, p_id: id, p_expected_updated_at: r.updated_at, p_note: null }), "walk to cancelled");
    }
  };
  const openOf = async (unit: string) => {
    const r = await db.rpc("unit_open_repair", { p_org: org, p_unit_type: "truck", p_unit_id: unit });
    if (r.error) throw new Error(`unit_open_repair: ${r.error.message}`);
    return r.data as { ro_number: string } | null;
  };
  for (const s of STATES) {
    for (const u of URGENCIES) {
      scenarios++;
      comparisons++;
      const t = await newTruck();
      const id = await create(t, { urgency: u, scheduled_on: today });
      await walk(id, s);
      const ts = isOpenRepair({ status: s, urgency: u });
      const sql = (await openOf(t)) !== null;
      if (ts !== sql) differences.push(`open repair ${s}/${u}: TypeScript says ${ts}, SQL says ${sql}`);
    }
  }
  scenarios++;
  comparisons++;
  const several = await newTruck();
  const made: Row[] = [];
  for (const [u, s, daysAgo] of [["urgent", "reported", 1], ["normal", "in_service", 5], ["urgent", "scheduled", 2], ["urgent", "reported", 2], ["low", "completed", 0]] as const) {
    const id = await create(several, { urgency: u, scheduled_on: today, reported_on: addDays(today, -daysAgo) });
    await walk(id, s);
    made.push(await read(id));
  }
  const ts = openRepairOf(made)?.ro_number ?? null;
  const sql = (await openOf(several))?.ro_number ?? null;
  if (ts !== sql) differences.push(`open repair of a truck with several: TypeScript says ${ts}, SQL says ${sql}`);
  const inService = made.find((r) => r.status === "in_service")!;
  await walk(inService.id, "cancelled");
  made.splice(made.indexOf(inService), 1, await read(inService.id));
  scenarios++;
  comparisons++;
  const ts2 = openRepairOf(made)?.ro_number ?? null;
  const sql2 = (await openOf(several))?.ro_number ?? null;
  if (ts2 !== sql2) differences.push(`open repair after the one in service is cancelled: TypeScript says ${ts2}, SQL says ${sql2}`);
}

let exitCode = 0;
/** Removes this run's room and user, or (with nulls) every leftover room and auth user of an interrupted run. */
const cleanup = async (orgId: string | null, userId: string | null) => {
  const rooms = orgId ? [orgId] : (must(await svc.from("organizations").select("id").like("name", `${PREFIX} %`), "list rooms") as { id: string }[]).map((r) => r.id);
  for (const T of ["repair_order_events", "repair_orders", "repair_order_number_counters", "trucks"]) {
    if (rooms.length) must(await svc.from(T).delete().in("organization_id", rooms), `clean ${T}`);
  }
  if (rooms.length) must(await svc.from("organizations").delete().in("id", rooms), "delete rooms");
  if (userId) {
    const { error } = await svc.auth.admin.deleteUser(userId);
    if (error) throw new Error(`delete user: ${error.message}`);
    return;
  }
  if (orgId) return;
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`list users: ${error.message}`);
    for (const user of data.users) {
      if (user.email?.startsWith(`${PREFIX}-`) && user.email.endsWith("@example.test")) {
        const del = await svc.auth.admin.deleteUser(user.id);
        if (del.error) throw new Error(`delete user: ${del.error.message}`);
      }
    }
    if (data.users.length < 1000) break;
  }
};

async function run(): Promise<void> {
  let org: string | null = null;
  let userId: string | null = null;
  try {
    await cleanup(null, null);
    const email = `${PREFIX}-${RUN}@example.test`;
    const password = `${PREFIX}-${randomBytes(12).toString("hex")}`;
    const created = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "QA Maintenance Parity" } });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;
    org = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN}`, timezone: TZ }).select("id").single(), "room") as { id: string }).id;
    must(await svc.from("organization_members").insert({ organization_id: org, user_id: userId, is_owner: true }).select("id"), "membership");
    const db = createClient(URL_, PUBLISHABLE, opts);
    const signIn = await db.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(signIn.error.message);
    let n = 0;
    const room = org;
    const newTruck = async () => (must(await svc.from("trucks").insert({ organization_id: room, unit_number: `MP-${++n}` }).select("id").single(), "truck") as { id: string }).id;
    await main(db, org, newTruck);
  } catch (e) {
    console.error(`qa:maintenance-parity stopped: ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  } finally {
    try {
      await cleanup(org, userId);
    } catch (e) {
      console.error(`qa:maintenance-parity cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
      exitCode = 1;
    }
  }
  for (const d of differences) console.log(`DIFF ${d}`);
  console.log(`\nmaintenance parity: ${scenarios} scenarios, ${comparisons} comparisons, ${differences.length} differences`);
  process.exit(differences.length > 0 ? 1 : exitCode);
}

void run();
