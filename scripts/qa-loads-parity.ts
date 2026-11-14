// Parity of the load rules: the same scenarios through the pure TypeScript
// functions (src/lib/loads/status-machine.ts, billing.ts) and the database
// functions (advance_load, step_back_load, cancel_load,
// set_load_billing_status, save_load), compared after every step: the
// status, every stop's arrived_at and departed_at, delivered_at, and the
// refusal code. Each step reads the load from the database, asks the
// TypeScript function what should happen, calls the SQL function, reads the
// load again and compares.
//
// Runs against the LOCAL stack only (part of `npm run qa:rls`), in a throwaway
// room it deletes afterwards. Prints one line per difference and a summary.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { canChangeBilling } from "../src/lib/loads/billing";
import { advance, canCancel, crewProblem, type CrewState, type MachineLoad, stepBack, validateStopEdit } from "../src/lib/loads/status-machine";
import type { BillingStatus, LoadStatus, StopType } from "../src/types/database";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!URL_ || !PUBLISHABLE || !SERVICE) {
  console.error("qa:parity needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY (npm run env:local).");
  process.exit(1);
}
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa:parity refuses to run against ${host}: only localhost or 127.0.0.1.`);
  process.exit(1);
}

const PREFIX = "qa-parity";
const RUN = randomBytes(4).toString("hex");
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc = createClient(URL_, SERVICE, opts);

type DbStop = { id: string; sequence: number; stop_type: StopType; place_id: string; appointment_start: string; arrived_at: string | null; departed_at: string | null };
type DbLoad = { id: string; status: LoadStatus; billing_status: BillingStatus; driver_id: string | null; truck_id: string | null; delivered_at: string | null; updated_at: string };
type Res = { data: unknown; error: { code?: string; message: string } | null };

let comparisons = 0;
const differences: string[] = [];
let scenarios = 0;

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}
const ms = (v: string | null) => (v === null ? null : Date.parse(v));

async function read(id: string): Promise<{ load: DbLoad; stops: DbStop[] }> {
  const load = must(await svc.from("loads").select("id, status, billing_status, driver_id, truck_id, delivered_at, updated_at").eq("id", id).single(), "read load") as DbLoad;
  const stops = must(await svc.from("load_stops").select("id, sequence, stop_type, place_id, appointment_start, arrived_at, departed_at").eq("load_id", id).order("sequence"), "read stops") as DbStop[];
  return { load, stops };
}
function machine(s: { load: DbLoad; stops: DbStop[] }): MachineLoad & { stops: (MachineLoad["stops"][number] & { place_id: string })[] } {
  return {
    status: s.load.status,
    billing_status: s.load.billing_status,
    driver_id: s.load.driver_id,
    truck_id: s.load.truck_id,
    delivered_at: s.load.delivered_at,
    stops: s.stops.map((x) => ({ id: x.id, stop_type: x.stop_type, place_id: x.place_id, arrived_at: x.arrived_at, departed_at: x.departed_at })),
  };
}
/** The comparable shape of a state: status, delivered_at and each stop's stamps in milliseconds. */
function shape(l: MachineLoad): string {
  return JSON.stringify({ status: l.status, delivered_at: ms(l.delivered_at), stops: l.stops.map((s) => [s.id, ms(s.arrived_at), ms(s.departed_at)]) });
}
function compare(label: string, want: { code: string | null; state?: MachineLoad }, res: Res, after: { load: DbLoad; stops: DbStop[] }) {
  comparisons++;
  const got = res.error ? res.error.message : null;
  if (got !== want.code) differences.push(`${label}: TypeScript says ${want.code ?? "ok"}, SQL says ${got ?? "ok"}`);
  if (want.state && shape(want.state) !== shape(machine(after))) differences.push(`${label}: state differs\n  ts  ${shape(want.state)}\n  sql ${shape(machine(after))}`);
}

async function main(db: SupabaseClient, org: string, fx: { customer: string; p: string[]; d: string[]; driver: string; truck: string }) {
  const save = (load: Record<string, unknown>, stops: { type: StopType; place: string }[]) =>
    db.rpc("save_load", {
      p_org: org, p_load_id: null, p_expected_updated_at: null, p_load: { customer_id: fx.customer, load_type: "spot", ...load },
      p_stops: stops.map((s, i) => ({ id: null, stop_type: s.type, place_id: s.place, appointment_start: new Date(Date.UTC(2030, 0, 1, i)).toISOString(), appointment_end: null, reference: null, notes: null })),
      p_charges: [],
    });
  const crew = { driver_id: fx.driver, truck_id: fx.truck };
  const PPDD = [{ type: "pickup" as const, place: fx.p[0] }, { type: "pickup" as const, place: fx.p[1] }, { type: "delivery" as const, place: fx.d[0] }, { type: "delivery" as const, place: fx.d[1] }];
  const PD = [{ type: "pickup" as const, place: fx.p[0] }, { type: "delivery" as const, place: fx.d[0] }];
  const newLoad = async (stops = PD, withCrew = true) => must(await save(withCrew ? crew : { driver_id: fx.driver }, stops), "save_load") as string;
  const t0 = Date.now() - 3 * 3600_000;

  /** One advance at `at` (null = now) through both sides. */
  /** The crew's problem as crewProblem sees it (the function checks it after the machine). */
  const crewStateOf = async (id: string): Promise<CrewState> => {
    const l = must(await svc.from("loads").select("driver_id, truck_id, trailer_id").eq("id", id).single(), "read crew") as { driver_id: string | null; truck_id: string | null; trailer_id: string | null };
    const row = async (T: string, cols: string, rid: string | null) =>
      rid === null ? null : (must(await svc.from(T).select(cols).eq("id", rid).single(), `read ${T}`) as unknown as Record<string, string | null>);
    const d = await row("drivers", "status, archived_at", l.driver_id);
    const t = await row("trucks", "archived_at", l.truck_id);
    const r = await row("trailers", "archived_at", l.trailer_id);
    return { driver_status: d?.status ?? null, driver_archived_at: d?.archived_at ?? null, truck_archived_at: t?.archived_at ?? null, trailer_archived_at: r?.archived_at ?? null };
  };
  const crewOf = async (id: string) => crewProblem(await crewStateOf(id));
  /** The TypeScript outcome of advancing `before` at `at`: advance's code or state, then the crew's problem; a malformed time is invalid_input (SQL) / RangeError (TS). */
  const tsAdvance = async (id: string, before: MachineLoad, at: string, now: string) => {
    let r: ReturnType<typeof advance>;
    try {
      r = advance(before, at, now);
    } catch (e) {
      if (e instanceof RangeError) return { code: "invalid_input" as string | null, state: before, stamp: null as string | null, stopId: null as string | null };
      throw e;
    }
    if (!r.ok) return { code: r.code as string | null, state: before, stamp: null, stopId: null };
    const crew = await crewOf(id);
    if (crew) return { code: crew as string | null, state: before, stamp: null, stopId: null };
    return { code: null, state: r.load, stamp: r.step.stamp as string | null, stopId: r.step.stopId };
  };
  const stepForward = async (label: string, id: string, at: string | null) => {
    const before = await read(id);
    const now = new Date().toISOString();
    let want = await tsAdvance(id, machine(before), at ?? now, now);
    const res = (await db.rpc("advance_load", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_at: at })) as Res;
    const after = await read(id);
    // A step at "now" stamps the database clock: run the TypeScript step again at
    // exactly the value the database stamped on that step's stop, and compare
    // everything else as it is (a stamp on the wrong stop fails).
    if (want.code === null && at === null && want.stamp !== null) {
      const stamped = after.stops.find((x) => x.id === want.stopId)?.[want.stamp as "arrived_at" | "departed_at"] ?? null;
      if (stamped !== null) want = await tsAdvance(id, machine(before), new Date(Date.parse(stamped)).toISOString(), now);
    }
    compare(label, { code: want.code, state: want.state }, res, after);
    return want.code === null;
  };
  const stepBackward = async (label: string, id: string) => {
    const before = await read(id);
    const ts = stepBack(machine(before), await crewStateOf(id));
    const res = (await db.rpc("step_back_load", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_note: "Parity" })) as Res;
    compare(label, { code: ts.ok ? null : ts.code, state: ts.ok ? ts.load : machine(before) }, res, await read(id));
    return ts.ok;
  };

  // 1. The two-pickup two-delivery walk forwards (entered times; one step at exactly the previous stamp) and backwards.
  scenarios++;
  const walk = await newLoad(PPDD);
  for (let i = 1; i <= 12; i++) {
    const at = new Date(t0 + (i === 6 ? 5 : i) * 10 * 60_000).toISOString(); // step 6 at exactly step 5's departure
    await stepForward(`PPDD forward ${i}`, walk, at);
  }
  await stepForward("PPDD forward past delivered", walk, null);
  for (let i = 1; i <= 13; i++) await stepBackward(`PPDD back ${i}`, walk);

  // 2. Every refusal of advance.
  scenarios++;
  const fut = await newLoad();
  await stepForward("advance 10 minutes ahead", fut, new Date(Date.now() + 10 * 60_000).toISOString());
  await stepForward("advance 4 minutes ahead", fut, new Date(Date.now() + 4 * 60_000).toISOString());
  const prev = await newLoad();
  for (let i = 1; i <= 3; i++) await stepForward(`walk ${i}`, prev, new Date(t0 + i * 60_000).toISOString());
  await stepForward("advance before the latest stamp", prev, new Date(t0 + 60_000 - 1).toISOString());
  await stepForward("advance at exactly the latest stamp", prev, new Date(t0 + 2 * 60_000).toISOString());
  const noCrew = await newLoad(PD, false);
  await stepForward("advance a booked load without a truck (crew_required)", noCrew, null);
  const cancelled = await newLoad();
  const c0 = await read(cancelled);
  must(await db.rpc("cancel_load", { p_org: org, p_load_id: cancelled, p_expected_updated_at: c0.load.updated_at, p_note: "Parity" }), "cancel");
  await stepForward("advance a cancelled load (no_next_step)", cancelled, null);
  await stepForward("advance a cancelled load 10 minutes ahead (time first)", cancelled, new Date(Date.now() + 10 * 60_000).toISOString());

  // 2b (fix round 1, F1). Entered times: non-finite, zone-less, the 60-day bound on either side of it.
  const DAY = 24 * 3600_000;
  const aged = await newLoad();
  await stepForward("advance at -infinity", aged, "-infinity");
  await stepForward("advance at infinity", aged, "infinity");
  await stepForward("advance 60 days and a minute back", aged, new Date(Date.now() - 60 * DAY - 60_000).toISOString());
  await stepForward("advance 60 days less a minute back", aged, new Date(Date.now() - 60 * DAY + 60_000).toISOString());
  await stepForward("then a step 59 days back", aged, new Date(Date.now() - 59 * DAY).toISOString());

  // 2c (fix round 1, F5). The crew's problem after the machine's checks.
  const crewLoad = async (trailer: boolean) => {
    const driver = (must(await svc.from("drivers").insert({ organization_id: org, driver_number: `PAR-${randomBytes(3).toString("hex").toUpperCase()}`, first_name: "Cre", last_name: "W", status: "active" }).select("id").single(), "driver") as { id: string }).id;
    const truck = (must(await svc.from("trucks").insert({ organization_id: org, unit_number: `PAR-${randomBytes(3).toString("hex").toUpperCase()}` }).select("id").single(), "truck") as { id: string }).id;
    const trailerId = trailer ? (must(await svc.from("trailers").insert({ organization_id: org, unit_number: `PAR-${randomBytes(3).toString("hex").toUpperCase()}` }).select("id").single(), "trailer") as { id: string }).id : null;
    const id = must(await save({ driver_id: driver, truck_id: truck, trailer_id: trailerId }, PD), "save_load") as string;
    return { id, driver, truck, trailer: trailerId };
  };
  const t1 = await crewLoad(false);
  must(await svc.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", t1.driver).select("id"), "terminate");
  await stepForward("advance with a terminated driver", t1.id, null);
  const t2 = await crewLoad(false);
  must(await svc.from("trucks").update({ archived_at: new Date().toISOString() }).eq("id", t2.truck).select("id"), "archive truck");
  await stepForward("advance with an archived truck", t2.id, null);
  const t3 = await crewLoad(true);
  await stepForward("advance with a live trailer", t3.id, null);
  must(await svc.from("trailers").update({ archived_at: new Date().toISOString() }).eq("id", t3.trailer as string).select("id"), "archive trailer");
  await stepForward("advance with an archived trailer", t3.id, null);
  await stepForward("an archived trailer and a time 10 minutes ahead (time first)", t3.id, new Date(Date.now() + 10 * 60_000).toISOString());

  // 2d (fix round 1, F2/F5). Malformed routes written by the service key, from booked (crew set), assigned and en route.
  const malformed = async (status: LoadStatus, types: StopType[]) => {
    const id = (must(await svc.from("loads").insert({ organization_id: org, customer_id: fx.customer, ...crew }).select("id").single(), "load") as { id: string }).id;
    for (const [i, t] of types.entries()) {
      must(await svc.from("load_stops").insert({ organization_id: org, load_id: id, sequence: i + 1, stop_type: t, place_id: t === "pickup" ? fx.p[0] : fx.d[0], appointment_start: new Date(Date.UTC(2030, 0, 1, i)).toISOString() }).select("id"), "stop");
    }
    must(await svc.from("loads").update({ status }).eq("id", id).select("id"), "status");
    return id;
  };
  const SHAPES: [string, StopType[]][] = [["delivery first", ["delivery", "pickup", "delivery"]], ["pickups only", ["pickup", "pickup"]], ["one pickup", ["pickup"]], ["no stops", []], ["pickup last", ["pickup", "delivery", "pickup"]]];
  for (const [name, types] of SHAPES) {
    scenarios++;
    await stepForward(`${name}: advance from booked`, await malformed("booked", types), null);
    const assigned = await malformed("assigned", types);
    await stepForward(`${name}: advance from assigned`, assigned, null);
    await stepBackward(`${name}: step back from assigned`, assigned);
    const moving = await malformed("en_route_to_shipper", types);
    await stepForward(`${name}: advance en route`, moving, null);
    await stepBackward(`${name}: step back en route`, moving);
  }

  // 3. Every refusal of stepBack.
  scenarios++;
  await stepBackward("step back a cancelled load", cancelled);
  const booked = await newLoad(PD, false);
  await stepBackward("step back a booked load", booked);
  const billed = await newLoad();
  for (let i = 1; i <= 6; i++) await stepForward(`to delivered ${i}`, billed, null);
  must(await svc.from("loads").update({ billing_status: "ready_to_bill" }).eq("id", billed).select("id"), "set billing");
  await stepBackward("step back once billing started", billed);

  // 3b (fix round 2, ruling 1). A delivered load whose crew can no longer haul it does not step
  // back; a step back between active statuses is not judged by the crew; billing comes first.
  scenarios++;
  const deliveredWith = async (trailer: boolean, broken: (c: Awaited<ReturnType<typeof crewLoad>>) => Promise<unknown>, steps = 6) => {
    const c = await crewLoad(trailer);
    for (let i = 0; i < steps; i++) await stepForward(`crew walk ${i + 1}`, c.id, null);
    await broken(c);
    return c;
  };
  const archive = async (T: string, id: string) => must(await svc.from(T).update({ archived_at: new Date().toISOString() }).eq("id", id).select("id"), `archive ${T}`);
  const terminate = async (id: string) => must(await svc.from("drivers").update({ status: "terminated", terminated_on: "2026-11-01" }).eq("id", id).select("id"), "terminate");
  const truckGone = await deliveredWith(false, (c) => archive("trucks", c.truck));
  await stepBackward("step back a delivered load whose truck was archived afterwards", truckGone.id);
  const trailerGone = await deliveredWith(true, (c) => archive("trailers", c.trailer as string));
  await stepBackward("step back a delivered load whose trailer was archived afterwards", trailerGone.id);
  const driverGone = await deliveredWith(false, (c) => terminate(c.driver));
  await stepBackward("step back a delivered load whose driver was terminated afterwards", driverGone.id);
  const driverArchived = await deliveredWith(true, async (c) => {
    await archive("drivers", c.driver);
    await archive("trucks", c.truck);
  });
  await stepBackward("step back a delivered load whose driver and truck were archived afterwards (driver first)", driverArchived.id);
  const billedGone = await deliveredWith(false, async (c) => {
    must(await svc.from("loads").update({ billing_status: "ready_to_bill" }).eq("id", c.id).select("id"), "set billing");
    await archive("trucks", c.truck);
  });
  await stepBackward("step back a billed delivered load whose truck was archived (billing first)", billedGone.id);
  const restored = await deliveredWith(false, (c) => archive("trucks", c.truck));
  must(await svc.from("trucks").update({ archived_at: null }).eq("id", restored.truck).select("id"), "restore truck");
  await stepBackward("step back a delivered load after its truck was restored", restored.id);
  for (const [steps, name] of [[5, "at receiver"], [3, "loaded"], [1, "en route to shipper"], [0, "assigned"]] as const) {
    const active = await deliveredWith(true, async (c) => {
      await terminate(c.driver);
      await archive("trucks", c.truck);
      await archive("trailers", c.trailer as string);
    }, steps);
    await stepBackward(`step back from ${name} with a terminated driver and archived units (not judged)`, active.id);
  }

  // 4. canCancel on every status.
  scenarios++;
  for (let steps = -1; steps <= 7; steps++) {
    const id = await newLoad(PD, steps >= 0); // -1: booked; 0: assigned; 1–6: on the road to delivered; 7: one step past

    for (let i = 0; i < steps; i++) await stepForward(`cancel setup ${steps}.${i}`, id, null);
    const before = await read(id);
    const ok = canCancel(before.load.status);
    const res = (await db.rpc("cancel_load", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_note: "Parity" })) as Res;
    const after = await read(id);
    const state = ok ? { ...machine(before), status: "cancelled" as const } : machine(before);
    compare(`cancel from ${before.load.status}`, { code: ok ? null : "not_cancellable", state }, res, after);
  }
  const twice = await read(cancelled);
  compare("cancel a cancelled load", { code: canCancel("cancelled") ? null : "not_cancellable", state: machine(twice) },
    (await db.rpc("cancel_load", { p_org: org, p_load_id: cancelled, p_expected_updated_at: twice.load.updated_at, p_note: "Parity" })) as Res, await read(cancelled));

  // 5. canChangeBilling for every pair, with and without a note, on a delivered load; and on a load not delivered.
  scenarios++;
  const STATUSES: BillingStatus[] = ["not_ready", "missing_paperwork", "ready_to_bill", "billed", "paid"];
  const done = await newLoad();
  for (let i = 1; i <= 6; i++) await stepForward(`billing setup ${i}`, done, null);
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      for (const note of [null, "Parity"]) {
        must(await svc.from("loads").update({ billing_status: from }).eq("id", done).select("id"), "set billing");
        const before = await read(done);
        const ts = canChangeBilling(before.load, to, note);
        const res = (await db.rpc("set_load_billing_status", { p_org: org, p_load_id: done, p_expected_updated_at: before.load.updated_at, p_to: to, p_note: note })) as Res;
        const after = await read(done);
        comparisons++;
        const want = ts.ok ? to : from;
        if (after.load.billing_status !== want) differences.push(`billing ${from} → ${to} (note ${note}): TypeScript leaves ${want}, SQL ${after.load.billing_status}`);
        compare(`billing ${from} → ${to} (note ${note ?? "none"})`, { code: ts.ok ? null : ts.code }, res, after);
      }
    }
  }
  const open = await newLoad();
  for (const to of STATUSES) {
    const before = await read(open);
    const ts = canChangeBilling(before.load, to, "Parity");
    const res = (await db.rpc("set_load_billing_status", { p_org: org, p_load_id: open, p_expected_updated_at: before.load.updated_at, p_to: to, p_note: "Parity" })) as Res;
    compare(`billing on ${before.load.status} → ${to}`, { code: ts.ok ? null : ts.code }, res, await read(open));
  }

  // 6. validateStopEdit through save_load.
  scenarios++;
  type After = { id: string | null; stop_type: StopType; place_id: string };
  const edit = async (label: string, id: string, build: (s: DbStop[]) => After[]) => {
    const before = await read(id);
    const after = build(before.stops);
    const ts = validateStopEdit(machine(before), after);
    const keys = Object.keys(ts);
    const want = keys.length === 0 ? null : keys.length === 1 && keys[0] === "stops" ? ts.stops : "stop_locked";
    const start = (a: After, i: number) => before.stops.find((s) => s.id === a.id)?.appointment_start ?? new Date(Date.UTC(2030, 0, 2, i)).toISOString();
    const res = (await db.rpc("save_load", {
      p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at,
      p_load: { customer_id: fx.customer, load_type: "spot", ...crew },
      p_stops: after.map((a, i) => ({ ...a, appointment_start: start(a, i), appointment_end: null, reference: null, notes: null })),
      p_charges: [],
    })) as Res;
    comparisons++;
    const got = res.error ? res.error.message : null;
    if (got !== want) differences.push(`stop edit "${label}": TypeScript ${JSON.stringify(ts)}, SQL ${got ?? "ok"}`);
  };
  const keep = (s: DbStop): After => ({ id: s.id, stop_type: s.stop_type, place_id: s.place_id });
  const road = await newLoad([{ type: "pickup", place: fx.p[0] }, { type: "delivery", place: fx.d[0] }, { type: "delivery", place: fx.d[1] }, { type: "delivery", place: fx.d[2] }]);
  for (let i = 1; i <= 4; i++) await stepForward(`edit setup ${i}`, road, null); // en route to the first delivery
  await edit("unchanged", road, (s) => s.map(keep));
  await edit("the departed pickup removed", road, (s) => s.slice(1).map(keep));
  await edit("the departed pickup at another place", road, (s) => [{ ...keep(s[0]), place_id: fx.p[1] }, ...s.slice(1).map(keep)]);
  await edit("the current stop retyped before arrival", road, (s) => [keep(s[0]), { ...keep(s[1]), stop_type: "pickup" }, ...s.slice(2).map(keep)]);
  await edit("the current stop at another place before arrival", road, (s) => [keep(s[0]), { ...keep(s[1]), place_id: fx.d[3] }, ...s.slice(2).map(keep)]);
  await edit("a new stop before the current one", road, (s) => [keep(s[0]), { id: null, stop_type: "delivery", place_id: fx.d[3] }, ...s.slice(1).map(keep)]);
  await edit("a locked id again later", road, (s) => [...s.map(keep), keep(s[1])]);
  await edit("an id the load does not have", road, (s) => [...s.map(keep), { id: fx.customer, stop_type: "delivery", place_id: fx.d[3] }]);
  await edit("an unlocked id twice", road, (s) => [...s.map(keep), keep(s[3])]);
  await edit("unlocked stops reordered", road, (s) => [keep(s[0]), keep(s[1]), keep(s[3]), keep(s[2])]);
  await edit("a delivery appended", road, (s) => [...s.map(keep), { id: null, stop_type: "delivery", place_id: fx.d[3] }]);
  await edit("an unlocked stop removed", road, (s) => s.slice(0, -1).map(keep));
  const closed = await newLoad();
  for (let i = 1; i <= 6; i++) await stepForward(`delivered setup ${i}`, closed, null);
  await edit("delivered: unchanged", closed, (s) => s.map(keep));
  await edit("delivered: a stop appended", closed, (s) => [...s.map(keep), { id: null, stop_type: "delivery", place_id: fx.d[3] }]);
  await edit("delivered: the last stop at another place", closed, (s) => [keep(s[0]), { ...keep(s[1]), place_id: fx.d[3] }]);
  const free = await newLoad(PPDD, false);
  await edit("booked: reordered freely", free, (s) => [keep(s[1]), keep(s[0]), keep(s[3]), keep(s[2])]);
  await edit("booked: an id twice", free, (s) => [keep(s[0]), keep(s[0]), keep(s[3])]);
}

let exitCode = 0;
/** Removes this run's room and user, or (with nulls) every leftover `qa-parity` room and auth user of an interrupted run. */
const cleanup = async (orgId: string | null, userId: string | null) => {
  const rooms = orgId ? [orgId] : (must(await svc.from("organizations").select("id").like("name", `${PREFIX} %`), "list rooms") as { id: string }[]).map((r) => r.id);
  for (const T of ["load_status_events", "load_charges", "load_stops", "loads", "equipment_assignments", "drivers", "trucks", "trailers", "places", "customers"]) {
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
    await cleanup(null, null); // leftovers of an interrupted run
    const email = `${PREFIX}-${RUN}@example.test`;
    const password = `${PREFIX}-${randomBytes(12).toString("hex")}`;
    const created = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "QA Parity" } });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;
    org = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN}` }).select("id").single(), "room") as { id: string }).id;
    must(await svc.from("organization_members").insert({ organization_id: org, user_id: userId, is_owner: true }).select("id"), "membership");
    const db = createClient(URL_, PUBLISHABLE, opts);
    const signIn = await db.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(signIn.error.message);
    const one = async (T: string, row: Record<string, unknown>) => (must(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T) as { id: string }).id;
    const place = (name: string) => one("places", { name, address_line1: "1 Dock Rd", city: "Gary", state: "IN", timezone: "America/Chicago" });
    const fx = {
      customer: await one("customers", { name: "Parity Grain" }),
      p: [await place("Parity Pickup 1"), await place("Parity Pickup 2")],
      d: [await place("Parity Drop 1"), await place("Parity Drop 2"), await place("Parity Drop 3"), await place("Parity Drop 4")],
      driver: await one("drivers", { driver_number: "PAR-1", first_name: "Pat", last_name: "Rity", status: "active" }),
      truck: await one("trucks", { unit_number: "PAR-T1" }),
    };
    await main(db, org, fx);
  } catch (e) {
    console.error(`qa:parity stopped: ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  } finally {
    try {
      await cleanup(org, userId);
    } catch (e) {
      console.error(`qa:parity cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
      exitCode = 1;
    }
  }
  for (const d of differences) console.log(`DIFF ${d}`);
  console.log(`\nparity: ${scenarios} scenarios, ${comparisons} comparisons, ${differences.length} differences`);
  process.exit(differences.length > 0 ? 1 : exitCode);
}

void run();
