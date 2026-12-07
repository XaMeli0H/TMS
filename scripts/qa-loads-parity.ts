// Parity of the load rules: the same scenarios through the pure TypeScript
// functions (src/lib/loads/status-machine.ts, billing.ts; Phase 5:
// src/lib/accounting/snapshot.ts, number.ts, rules.ts) and the database
// functions (advance_load, step_back_load, cancel_load,
// set_load_billing_status, save_load; Phase 5: invoice_create), compared after every step: the
// status, every stop's arrived_at and departed_at, delivered_at, the time the
// load entered its status (statusEntry over the database's history, so a
// stored time of a step without a stamp is compared too), the refusal code,
// and for time_before_previous the reference the database names (DETAIL)
// against stepReference. Each step reads the load from the database, asks the
// TypeScript function what should happen, calls the SQL function, reads the
// load again and compares. Company rules (2026-11-16): the invoice's papers
// (papers.ts papersMissing in createInvoiceProblem against
// invoice_papers_missing_row inside invoice_create), with a scenario that
// lacks each paper in turn.
// Decisions 2026-11-17 (migration 0027): an arrival too fast for its leg
// (tooFastStep against advance_load step 4b, refused without p_confirmed and
// marked in its event with it), and the unit statuses that keep a truck or
// trailer off a new load (unitRefusal against sync_load_assignment, through
// assign_load, for every status of each kind).
//
// Runs against the LOCAL stack only (part of `npm run qa:rls`), in a throwaway
// room it deletes afterwards. Prints one line per difference and a summary.
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { dayIn } from "../src/lib/accounting/dates";
import { invoiceNumber } from "../src/lib/accounting/number";
import { papersMissing, TONU_PAPERS } from "../src/lib/accounting/papers";
import { createInvoiceProblem } from "../src/lib/accounting/rules";
import { buildInvoiceSnapshot, type SnapshotInput } from "../src/lib/accounting/snapshot";
import { podState } from "../src/lib/documents/pod";
import { todayIn } from "../src/lib/format/datetime";
import { tripDays } from "../src/lib/planner/home-time";
import { canChangeBilling } from "../src/lib/loads/billing";
import { unitRefusal } from "../src/lib/loads/assign-rules";
import {
  advance, canCancel, crewProblem, type CrewState, type LegPlace, type MachineLoad, type StatusEvent, statusEntry, stepBack, stepReference, tooFastStep, TRIP_STATUSES, validateStopEdit,
} from "../src/lib/loads/status-machine";
import { TRAILER_STATUSES } from "../src/lib/trailers/model";
import { TRUCK_STATUSES } from "../src/lib/trucks/model";
import type { BillingStatus, ChargeKind, LoadStatus, PodState, StopType } from "../src/types/database";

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
type DbEvent = StatusEvent & { from_status: string | null; created_at: string };
type Res = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };

let comparisons = 0;
const differences: string[] = [];
let scenarios = 0;

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}
const ms = (v: string | null) => (v === null ? null : Date.parse(v));

type Snapshot = { load: DbLoad; stops: DbStop[]; events: DbEvent[] };

async function read(id: string): Promise<Snapshot> {
  const load = must(await svc.from("loads").select("id, status, billing_status, driver_id, truck_id, delivered_at, updated_at").eq("id", id).single(), "read load") as DbLoad;
  const stops = must(await svc.from("load_stops").select("id, sequence, stop_type, place_id, appointment_start, arrived_at, departed_at").eq("load_id", id).order("sequence"), "read stops") as DbStop[];
  const events = must(
    await svc.from("load_status_events").select("field, from_status, to_status, stop_id, note, occurred_at, recorded_at, created_at").eq("load_id", id).order("recorded_at").order("created_at").order("id"),
    "read events",
  ) as DbEvent[];
  return { load, stops, events };
}
function machine(s: Snapshot): MachineLoad & { stops: (MachineLoad["stops"][number] & { place_id: string })[] } {
  const stops = s.stops.map((x) => ({ id: x.id, stop_type: x.stop_type, place_id: x.place_id, arrived_at: x.arrived_at, departed_at: x.departed_at }));
  return {
    status: s.load.status,
    billing_status: s.load.billing_status,
    driver_id: s.load.driver_id,
    truck_id: s.load.truck_id,
    delivered_at: s.load.delivered_at,
    stops,
    // The entry of the current status as the pure rule reads the database's history.
    entered_at: statusEntry({ status: s.load.status, stops }, s.events),
  };
}
/** The comparable shape of a state: status, delivered_at, the entry of the status and each stop's stamps in milliseconds. */
function shape(l: MachineLoad): string {
  return JSON.stringify({ status: l.status, delivered_at: ms(l.delivered_at), entered_at: ms(l.entered_at ?? null), stops: l.stops.map((s) => [s.id, ms(s.arrived_at), ms(s.departed_at)]) });
}
function compare(label: string, want: { code: string | null; state?: MachineLoad; limit?: string | null }, res: Res, after: Snapshot) {
  comparisons++;
  const got = res.error ? res.error.message : null;
  if (got !== want.code) differences.push(`${label}: TypeScript says ${want.code ?? "ok"}, SQL says ${got ?? "ok"}`);
  // time_before_previous names its limit: the database's DETAIL is the pure stepReference.
  if (got === "time_before_previous" && want.code === "time_before_previous" && want.limit !== undefined && ms(res.error?.details ?? null) !== ms(want.limit)) {
    differences.push(`${label}: TypeScript names the limit ${want.limit}, SQL ${res.error?.details ?? "none"}`);
  }
  if (want.state && shape(want.state) !== shape(machine(after))) differences.push(`${label}: state differs\n  ts  ${shape(want.state)}\n  sql ${shape(machine(after))}`);
}
const TRIP: readonly string[] = TRIP_STATUSES;
/**
 * The two properties of the A1-1 rule on the database's history: every status
 * event happened no later than it was recorded, and the times of the trip's
 * steps still in effect (a forward step pushes, a step back pops) never decrease.
 */
function recordedAfterHappened(label: string, after: Snapshot) {
  comparisons++;
  const chain: number[] = [];
  for (const e of after.events) {
    if (Date.parse(e.occurred_at) > Date.parse(e.recorded_at)) differences.push(`${label}: an event to ${e.to_status} happened at ${e.occurred_at}, after it was recorded (${e.recorded_at})`);
    if (e.field !== "status") continue;
    if (e.note !== null) {
      if (e.from_status !== null && TRIP.includes(e.from_status)) chain.pop();
    } else if (TRIP.includes(e.to_status)) {
      const t = Date.parse(e.occurred_at);
      if (chain.length > 0 && t < chain[chain.length - 1]) differences.push(`${label}: the chain goes back in time at ${e.to_status} (${e.occurred_at})`);
      chain.push(t);
    }
  }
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
  /** The places of the load's stops in order, as tooFastStep reads them (decision 12). */
  const placesOf = async (id: string): Promise<LegPlace[]> => {
    const rows = must(await svc.from("load_stops").select("sequence, places(lat, lng, name)").eq("load_id", id).order("sequence"), "read places") as unknown as
      { sequence: number; places: { lat: number | string | null; lng: number | string | null; name: string } }[];
    const num = (v: number | string | null) => (v === null ? null : Number(v));
    return rows.map((r) => ({ lat: num(r.places.lat), lng: num(r.places.lng), name: r.places.name }));
  };
  /** The TypeScript outcome of advancing `before` at `at`: advance's code or state, then the crew's problem; a malformed time is invalid_input (SQL) / RangeError (TS). */
  const tsAdvance = async (id: string, before: MachineLoad, at: string, now: string, confirmed = false) => {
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
    // Decision 12: after the crew, an arrival too fast for its leg, unless confirmed (step 4b).
    const stored = r.step.stamp === null ? null : (r.load.stops.find((x) => x.id === r.step.stopId)?.[r.step.stamp] ?? null);
    if (!confirmed && stored !== null && tooFastStep(before, r.step, stored, await placesOf(id)) !== null) return { code: "step_too_fast" as string | null, state: before, stamp: null, stopId: null };
    return { code: null, state: r.load, stamp: r.step.stamp as string | null, stopId: r.step.stopId };
  };
  const stepForward = async (label: string, id: string, at: string | null, confirmed = false) => {
    const before = await read(id);
    const jsBefore = Date.now();
    const now = new Date(jsBefore).toISOString();
    const m = machine(before);
    let want = await tsAdvance(id, m, at ?? now, now, confirmed);
    const limit = stepReference(m);
    const res = (await db.rpc("advance_load", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_at: at, p_confirmed: confirmed })) as Res;
    const jsAfter = Date.now();
    const after = await read(id);
    // A step at "now", or at a time ahead of the clock (stored as now), takes the
    // database clock: read the time the database stored (the stamp of that
    // step's stop, else the entry of the new status), check it is the clock of
    // the call, and run the TypeScript step again with that instant as now.
    if (want.code === null && !res.error) {
      const stored = machine(after);
      const dbAt = want.stamp !== null ? (after.stops.find((x) => x.id === want.stopId)?.[want.stamp as "arrived_at" | "departed_at"] ?? null) : (stored.entered_at ?? null);
      const clamped = at === null || Date.parse(at) > jsBefore;
      if (clamped && dbAt !== null) {
        comparisons++;
        const t = Date.parse(dbAt);
        if (at !== null && (t < jsBefore - 2_000 || t > jsAfter + 2_000)) differences.push(`${label}: a time ahead was stored as ${dbAt}, not the clock of the call`);
        want = await tsAdvance(id, m, at ?? new Date(t).toISOString(), new Date(t).toISOString(), confirmed);
      }
    }
    compare(label, { code: want.code, state: want.state, limit }, res, after);
    recordedAfterHappened(label, after);
    return want.code === null;
  };
  const stepBackward = async (label: string, id: string) => {
    const before = await read(id);
    const ts = stepBack(machine(before), await crewStateOf(id));
    const res = (await db.rpc("step_back_load", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_note: "Parity" })) as Res;
    // A step back is not an entry: the status it returns to keeps the entry the history had for it.
    const state = ts.ok ? { ...ts.load, entered_at: statusEntry(ts.load, before.events) } : machine(before);
    const after = await read(id);
    compare(label, { code: ts.ok ? null : ts.code, state }, res, after);
    recordedAfterHappened(label, after);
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

  // 2e (exploratory fix wave, A1-1). A step's time against the trip's own chain.
  scenarios++;
  /** The scenario reaches the branch it is about: the verdict both sides agreed on is the intended one. */
  const reaches = (label: string, ok: boolean, intended: boolean) => {
    comparisons++;
    if (ok !== intended) differences.push(`${label}: meant to be ${intended ? "accepted" : "refused"}, both sides say otherwise`);
  };
  const MIN = 60_000;
  const iso = (t: number) => new Date(t).toISOString();
  const floorMinute = (t: number) => Math.floor(t / MIN) * MIN;
  // The tester's steps: Start trip now; an arrival hours before it (refused, the limit named);
  // the arrival now; Loaded two minutes ahead (stored as now); departed, arrived, delivered now.
  const tester = await newLoad();
  reaches("tester: Start trip now", await stepForward("tester: Start trip now", tester, null), true);
  reaches("tester: arrived at shipper six hours before the start", await stepForward("tester: arrived at shipper six hours before the start", tester, iso(Date.now() - 6 * 60 * MIN)), false);
  reaches("tester: arrived at shipper now", await stepForward("tester: arrived at shipper now", tester, null), true);
  reaches("tester: loaded two minutes ahead (stored as now)", await stepForward("tester: loaded two minutes ahead (stored as now)", tester, iso(Date.now() + 2 * MIN)), true);
  reaches("tester: departed shipper now", await stepForward("tester: departed shipper now", tester, null), true);
  reaches("tester: arrived at receiver now", await stepForward("tester: arrived at receiver now", tester, null), true);
  reaches("tester: mark delivered now", await stepForward("tester: mark delivered now", tester, null), true);
  // A time in the reference's own minute is stored as the reference.
  const sameMinute = await newLoad();
  const startAt = floorMinute(Date.now() - 3 * 60 * MIN) + 25_000 + 123;
  reaches("same minute: start at :25.123", await stepForward("same minute: start at :25.123", sameMinute, iso(startAt)), true);
  reaches("same minute: arrived in the start's minute (stored as the start)", await stepForward("same minute: arrived in the start's minute (stored as the start)", sameMinute, iso(floorMinute(startAt))), true);
  reaches("same minute: loaded a minute before (refused)", await stepForward("same minute: loaded a minute before (refused)", sameMinute, iso(floorMinute(startAt) - MIN)), false);
  reaches("same minute: loaded in the arrival's minute", await stepForward("same minute: loaded in the arrival's minute", sameMinute, iso(floorMinute(startAt) + 59_000)), true);
  // A step without a stamp (Loaded) typed in the arrival's minute, before the arrival: clamped to the
  // reference on both sides; the stored entry is compared (shape) and checked to be the arrival (A1 fix round 1, ruling 4).
  const clampNoStamp = await newLoad();
  const arriveAt = floorMinute(Date.now() - 2 * 60 * MIN) + 40_500;
  reaches("clamp: start", await stepForward("clamp: start", clampNoStamp, iso(arriveAt - 10 * MIN)), true);
  reaches("clamp: arrived at :40.500", await stepForward("clamp: arrived at :40.500", clampNoStamp, iso(arriveAt)), true);
  reaches("clamp: loaded at :10 of the arrival's minute", await stepForward("clamp: loaded at :10 of the arrival's minute (stored as the arrival)", clampNoStamp, iso(floorMinute(arriveAt) + 10_000)), true);
  {
    comparisons++;
    const stored = machine(await read(clampNoStamp));
    if (stored.status !== "loaded" || ms(stored.entered_at ?? null) !== arriveAt) differences.push(`clamp: Loaded was stored at ${stored.entered_at}, not the arrival ${iso(arriveAt)}`);
  }
  // Ahead within the tolerance on a step without a stamp and on one with a stamp.
  const ahead = await newLoad();
  reaches("ahead: start four minutes ahead (stored as now)", await stepForward("ahead: start four minutes ahead (stored as now)", ahead, iso(Date.now() + 4 * MIN)), true);
  reaches("ahead: arrived three minutes ahead (stored as now)", await stepForward("ahead: arrived three minutes ahead (stored as now)", ahead, iso(Date.now() + 3 * MIN)), true);
  reaches("ahead: loaded six minutes ahead (refused)", await stepForward("ahead: loaded six minutes ahead (refused)", ahead, iso(Date.now() + 6 * MIN)), false);
  // A step back is not an entry: re-entry between Start trip and the undone arrival is accepted, before Start trip refused.
  const backAgain = await newLoad();
  const T = floorMinute(Date.now());
  reaches("re-entry: start two hours ago", await stepForward("re-entry: start two hours ago", backAgain, iso(T - 120 * MIN)), true);
  reaches("re-entry: arrived an hour ago", await stepForward("re-entry: arrived an hour ago", backAgain, iso(T - 60 * MIN)), true);
  reaches("re-entry: step back from at shipper", await stepBackward("re-entry: step back from at shipper", backAgain), true);
  reaches("re-entry: arrived ninety minutes ago (between the start and the undone arrival)", await stepForward("re-entry: arrived ninety minutes ago (between the start and the undone arrival)", backAgain, iso(T - 90 * MIN)), true);
  reaches("re-entry: loaded eighty minutes ago", await stepForward("re-entry: loaded eighty minutes ago", backAgain, iso(T - 80 * MIN)), true);
  reaches("re-entry: step back from loaded", await stepBackward("re-entry: step back from loaded", backAgain), true);
  reaches("re-entry: step back from at shipper again", await stepBackward("re-entry: step back from at shipper again", backAgain), true);
  reaches("re-entry: arrived before the start (before the entry of the current status)", await stepForward("re-entry: arrived before the start (before the entry of the current status)", backAgain, iso(T - 121 * MIN)), false);
  reaches("re-entry: arrived in the start's minute", await stepForward("re-entry: arrived in the start's minute", backAgain, iso(T - 120 * MIN)), true);
  // A trip entered after the fact: booked and assigned now, the trip hours earlier.
  const late = await newLoad();
  reaches("after the fact: start five hours before the assignment", await stepForward("after the fact: start five hours before the assignment", late, iso(T - 300 * MIN)), true);
  reaches("after the fact: arrived six hours ago (before the start)", await stepForward("after the fact: arrived six hours ago (before the start)", late, iso(T - 360 * MIN)), false);
  reaches("after the fact: arrived four hours ago", await stepForward("after the fact: arrived four hours ago", late, iso(T - 240 * MIN)), true);
  reaches("after the fact: step back to en route", await stepBackward("after the fact: step back to en route", late), true);
  reaches("after the fact: step back to assigned", await stepBackward("after the fact: step back to assigned", late), true);
  reaches("after the fact: start again twelve days back (assigned is no floor)", await stepForward("after the fact: start again twelve days back (assigned is no floor)", late, iso(T - 12 * 24 * 60 * MIN)), true);

  // 2f (decision 12, migration 0027). An arrival too fast for its leg: Chicago to Dallas (about 800
  // straight-line miles, 640 minutes at 75 mph), a short leg (Chicago to Joliet, under 50 miles), and
  // the same leg confirmed; the confirmed step's event says time_confirmed.
  scenarios++;
  {
    const coords = async (name: string, lat: number, lng: number) =>
      (must(await svc.from("places").insert({ organization_id: org, name, address_line1: "1 Dock Rd", city: "Gary", state: "IN", timezone: "America/Chicago", lat, lng }).select("id").single(), "place") as { id: string }).id;
    const chi = await coords("Parity Chicago", 41.8781, -87.6298);
    const dal = await coords("Parity Dallas", 32.7767, -96.797);
    const jol = await coords("Parity Joliet", 41.525, -88.0817);
    const T0 = floorMinute(Date.now() - 20 * 60 * MIN);
    const toDeparture = async (label: string, stops: { type: StopType; place: string }[]) => {
      const id = await newLoad(stops);
      for (let i = 0; i < 4; i++) reaches(`${label}: step ${i + 1}`, await stepForward(`${label}: step ${i + 1}`, id, iso(T0 + i * MIN)), true);
      return id;
    };
    const far = await toDeparture("too fast", [{ type: "pickup", place: chi }, { type: "delivery", place: dal }]);
    reaches("too fast: arrived an hour after the departure (asked)", await stepForward("too fast: arrived an hour after the departure (asked)", far, iso(T0 + 63 * MIN)), false);
    reaches("too fast: arrived 600 minutes after (asked)", await stepForward("too fast: arrived 600 minutes after (asked)", far, iso(T0 + 603 * MIN)), false);
    reaches("too fast: the same, confirmed", await stepForward("too fast: the same, confirmed", far, iso(T0 + 603 * MIN), true), true);
    {
      comparisons++;
      const e = must(await svc.from("load_status_events").select("to_status, time_confirmed").eq("load_id", far), "events") as { to_status: string; time_confirmed: boolean | null }[];
      if (!e.some((x) => x.to_status === "at_receiver" && x.time_confirmed === true) || e.some((x) => x.to_status !== "at_receiver" && x.time_confirmed !== null)) differences.push(`too fast: events ${JSON.stringify(e)}`);
    }
    const slow = await toDeparture("long enough", [{ type: "pickup", place: chi }, { type: "delivery", place: dal }]);
    reaches("long enough: arrived 700 minutes after (not asked)", await stepForward("long enough: arrived 700 minutes after (not asked)", slow, iso(T0 + 703 * MIN)), true);
    const near = await toDeparture("short leg", [{ type: "pickup", place: chi }, { type: "delivery", place: jol }]);
    reaches("short leg: arrived a minute after (never asked)", await stepForward("short leg: arrived a minute after (never asked)", near, iso(T0 + 4 * MIN)), true);
    const blank = await toDeparture("no coordinates", [{ type: "pickup", place: chi }, { type: "delivery", place: fx.d[0] }]);
    reaches("no coordinates: arrived a minute after (never asked)", await stepForward("no coordinates: arrived a minute after (never asked)", blank, iso(T0 + 4 * MIN)), true);
  }

  // 2g (decision 11, migration 0027). Every status of a truck and of a trailer, newly put on a load
  // through assign_load: the database's refusal against unitRefusal of its kind.
  scenarios++;
  for (const kind of ["truck", "trailer"] as const) {
    for (const { value: status } of kind === "truck" ? TRUCK_STATUSES : TRAILER_STATUSES) {
      const T = kind === "truck" ? "trucks" : "trailers";
      const unit = (must(await svc.from(T).insert({ organization_id: org, unit_number: `PAR-S-${randomBytes(3).toString("hex").toUpperCase()}`, status }).select("id").single(), T) as { id: string }).id;
      const id = await newLoad(PD, false);
      const l = await read(id);
      const res = (await db.rpc("assign_load", {
        p_org: org, p_load_id: id, p_expected_updated_at: l.load.updated_at, p_driver_id: fx.driver,
        p_truck_id: kind === "truck" ? unit : fx.truck, p_trailer_id: kind === "trailer" ? unit : null,
      })) as Res;
      comparisons++;
      const want = unitRefusal({ status }, kind)?.code ?? null;
      const got = res.error ? res.error.message : null;
      if (got !== want) differences.push(`${kind} ${status}: TypeScript says ${want ?? "ok"}, SQL says ${got ?? "ok"}`);
      if (got !== null && res.error?.details !== `${kind}_id`) differences.push(`${kind} ${status}: DETAIL ${res.error?.details}, want ${kind}_id`);
    }
  }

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
    const state = ok ? { ...machine(before), status: "cancelled" as const, entered_at: null } : machine(before);
    compare(`cancel from ${before.load.status}`, { code: ok ? null : "not_cancellable", state }, res, after);
  }
  const twice = await read(cancelled);
  compare("cancel a cancelled load", { code: canCancel("cancelled") ? null : "not_cancellable", state: machine(twice) },
    (await db.rpc("cancel_load", { p_org: org, p_load_id: cancelled, p_expected_updated_at: twice.load.updated_at, p_note: "Parity" })) as Res, await read(cancelled));

  // 5. canChangeBilling for every pair, with and without a note, with and without the POD override,
  // with no POD, a pending one and an accepted one, on a delivered load; and on a load not delivered.
  scenarios++;
  const STATUSES: BillingStatus[] = ["not_ready", "missing_paperwork", "ready_to_bill", "billed", "paid"];
  /** The load's POD as load_list.pod_state says it, through the pure rule over its documents (the service key reads no load_list rows). */
  const podOf = async (id: string): Promise<PodState> =>
    podState(must(await svc.from("load_documents").select("kind, review_status, archived_at").eq("load_id", id), "read documents") as { kind: "pod"; review_status: "pending" | "accepted" | "rejected"; archived_at: string | null }[]);
  const setPod = async (id: string, pod: PodState) => {
    must(await svc.from("load_documents").delete().eq("load_id", id).select("id"), "clear documents");
    if (pod === "none") return;
    must(
      await svc.from("load_documents").insert({
        organization_id: org, load_id: id, kind: "pod", file_path: `${org}/${id}/${randomUUID()}.pdf`, original_name: "POD.pdf", size_bytes: 10, mime: "application/pdf",
        review_status: pod, reviewed_at: pod === "pending" ? null : new Date().toISOString(),
      }).select("id"),
      "POD",
    );
  };
  const done = await newLoad();
  for (let i = 1; i <= 6; i++) await stepForward(`billing setup ${i}`, done, null);
  for (const pod of ["none", "pending", "accepted"] as const) {
    await setPod(done, pod);
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        for (const note of [null, "Parity"]) {
          for (const override of [false, true]) {
            must(await svc.from("loads").update({ billing_status: from }).eq("id", done).select("id"), "set billing");
            const before = await read(done);
            const ts = canChangeBilling({ ...before.load, pod_state: await podOf(done) }, to, note, override);
            const res = (await db.rpc("set_load_billing_status", { p_org: org, p_load_id: done, p_expected_updated_at: before.load.updated_at, p_to: to, p_note: note, p_pod_override: override })) as Res;
            const after = await read(done);
            comparisons++;
            const want = ts.ok ? to : from;
            const label = `billing ${from} → ${to} (POD ${pod}, note ${note ?? "none"}, override ${override})`;
            if (after.load.billing_status !== want) differences.push(`${label}: TypeScript leaves ${want}, SQL ${after.load.billing_status}`);
            compare(label, { code: ts.ok ? null : ts.code }, res, after);
          }
        }
      }
    }
  }
  const open = await newLoad();
  for (const to of [...STATUSES, "written_off"]) {
    const before = await read(open);
    const ts = canChangeBilling({ ...before.load, pod_state: await podOf(open) }, to, "Parity", true);
    const res = (await db.rpc("set_load_billing_status", { p_org: org, p_load_id: open, p_expected_updated_at: before.load.updated_at, p_to: to, p_note: "Parity", p_pod_override: true })) as Res;
    compare(`billing on ${before.load.status} → ${to}`, { code: ts.ok ? null : ts.code }, res, await read(open));
  }

  // 5b (Phase 5). invoice_create against buildInvoiceSnapshot, invoiceNumber and createInvoiceProblem:
  // the refusal, then every column of the snapshot and its lines, and the reissue's number after a void.
  scenarios++;
  const room = must(await svc.from("organizations").select("timezone").eq("id", org).single(), "room") as { timezone: string };
  type Charge = { kind: ChargeKind; amount_cents: number; description: string | null };
  /**
   * The papers an invoice needs (company rules, 2026-11-16), as document rows written with the service key (no stored
   * file: invoice_papers_missing_row reads the rows only), accepted unless `review` says. setPod above clears a load's
   * documents, so these go on loads of this section only.
   */
  const addPapers = async (id: string, kinds: readonly ("rate_confirmation" | "bol" | "pod")[] = ["rate_confirmation", "bol", "pod"], review: "accepted" | "pending" | "rejected" = "accepted") => {
    for (const kind of kinds) {
      must(
        await svc.from("load_documents").insert({
          organization_id: org, load_id: id, kind, file_path: `${org}/${id}/${randomUUID()}.pdf`, original_name: `${kind}.pdf`, size_bytes: 10, mime: "application/pdf",
          review_status: review, review_note: review === "rejected" ? "Parity" : null, reviewed_at: review === "pending" ? null : new Date().toISOString(),
        }).select("id"),
        `${kind} paper`,
      );
    }
  };
  /** A delivered load with `charges`, moved to ready_to_bill (the POD override) unless `ready` is false; with the three accepted papers unless `papers` is false. */
  const billable = async (stops: { type: StopType; place: string }[], charges: Charge[], ready = true, papers = true) => {
    const id = must(
      await db.rpc("save_load", {
        p_org: org, p_load_id: null, p_expected_updated_at: null, p_load: { customer_id: fx.customer, load_type: "spot", customer_ref: "PAR-REF", ...crew },
        p_stops: stops.map((x, i) => ({ id: null, stop_type: x.type, place_id: x.place, appointment_start: new Date(Date.UTC(2030, 0, 1, i)).toISOString(), appointment_end: null, reference: null, notes: null })),
        p_charges: charges.map((c) => ({ id: null, ...c })),
      }),
      "save_load",
    ) as string;
    for (let i = 0; i < 3 * stops.length + 2; i++) {
      const l = (await read(id)).load;
      if (l.status === "delivered") break;
      must(await db.rpc("advance_load", { p_org: org, p_load_id: id, p_expected_updated_at: l.updated_at, p_at: null }), "advance");
    }
    if (ready) {
      const l = (await read(id)).load;
      must(await db.rpc("set_load_billing_status", { p_org: org, p_load_id: id, p_expected_updated_at: l.updated_at, p_to: "ready_to_bill", p_note: "Parity", p_pod_override: true }), "ready");
    }
    if (papers) await addPapers(id);
    return id;
  };
  /** What the pure functions say of invoicing `id` on `issuedOn`: the refusal, else the snapshot and the number. */
  const tsInvoice = async (id: string, issuedOn: string) => {
    const l = must(await svc.from("loads").select("load_number, customer_ref, customer_id, status, billing_status, delivered_at, cancelled_at, imported_at").eq("id", id).single(), "load") as {
      load_number: string; customer_ref: string | null; customer_id: string; status: LoadStatus; billing_status: BillingStatus; delivered_at: string | null; cancelled_at: string | null; imported_at: string | null;
    };
    const tonu = l.status === "cancelled"; // 0047: a cancelled load is invoiced for its TONU lines only
    const charges = must(await svc.from("load_charges").select("sequence, kind, description, amount_cents").eq("load_id", id), "charges") as SnapshotInput["charges"];
    const invoices = must(await svc.from("invoices").select("status").eq("load_id", id), "invoices") as { status: string }[];
    const documents = must(await svc.from("load_documents").select("kind, review_status, archived_at").eq("load_id", id), "documents") as Parameters<typeof papersMissing>[0];
    const billed = tonu ? charges.filter((c) => c.kind === "tonu") : charges;
    const total = billed.reduce((sum, c) => sum + c.amount_cents, 0);
    const today = todayIn(room.timezone);
    const code = createInvoiceProblem(
      { status: l.status, billing_status: l.billing_status, has_live_invoice: invoices.some((i) => i.status !== "void"), delivered_on: l.delivered_at === null ? null : dayIn(l.delivered_at, room.timezone), charge_count: billed.length, total_cents: total, papers_missing: papersMissing(documents, tonu ? TONU_PAPERS : undefined),
        cancelled_on: l.cancelled_at === null ? null : dayIn(l.cancelled_at, room.timezone), imported: l.imported_at !== null },
      issuedOn,
      today,
    );
    const customer = must(await svc.from("customers").select("id, name, address_line1, city, state, zip, mc_number, billing_email, payment_terms_days").eq("id", l.customer_id).single(), "customer") as SnapshotInput["customer"];
    const stops = (must(await svc.from("load_stops").select("sequence, stop_type, arrived_at, appointment_start, places(city, state, timezone)").eq("load_id", id), "stops") as unknown as
      { sequence: number; stop_type: StopType; arrived_at: string | null; appointment_start: string; places: { city: string; state: string; timezone: string } }[])
      .map((x) => ({ sequence: x.sequence, stop_type: x.stop_type, arrived_at: x.arrived_at, appointment_start: x.appointment_start, city: x.places.city, state: x.places.state, timezone: x.places.timezone }));
    const settings = must(await svc.from("accounting_settings").select("default_payment_terms_days, carrier_details, remit_to, invoice_footer").eq("organization_id", org).maybeSingle(), "settings") as
      { default_payment_terms_days: number; carrier_details: string | null; remit_to: string | null; invoice_footer: string | null } | null;
    const roomName = (must(await svc.from("organizations").select("name").eq("id", org).single(), "room name") as { name: string }).name;
    const snapshot = buildInvoiceSnapshot({
      load: l, customer, stops, charges, issuedOn, tonu, roomDefaultTermsDays: settings?.default_payment_terms_days ?? null,
      room: { name: roomName, carrier_details: settings?.carrier_details ?? null, remit_to: settings?.remit_to ?? null, invoice_footer: settings?.invoice_footer ?? null },
    });
    return { code, snapshot, number: invoiceNumber(l.load_number, invoices.length + 1) };
  };
  const SNAPSHOT_KEYS = [
    "customer_id", "customer_name", "customer_address_line1", "customer_city", "customer_state", "customer_zip", "customer_mc_number", "customer_billing_email",
    "load_number", "customer_ref", "pickup_city", "pickup_state", "pickup_on", "delivery_city", "delivery_state", "delivery_on", "total_cents",
    "payment_terms_days", "issued_on", "due_on", "carrier_name", "carrier_details", "remit_to", "invoice_footer",
  ] as const;
  const invoiceStep = async (label: string, id: string, issuedOn: string | null) => {
    const on = issuedOn ?? todayIn(room.timezone);
    const ts = await tsInvoice(id, on);
    const before = await read(id);
    const res = (await db.rpc("invoice_create", { p_org: org, p_load_id: id, p_expected_updated_at: before.load.updated_at, p_issued_on: issuedOn })) as Res;
    compare(label, { code: ts.code }, res, await read(id));
    if (res.error || ts.code !== null) return null;
    const inv = must(await svc.from("invoices").select("*").eq("id", res.data as string).single(), "invoice") as Record<string, unknown>;
    const lines = must(await svc.from("invoice_lines").select("sequence, kind, description, amount_cents").eq("invoice_id", res.data as string).order("sequence"), "lines");
    comparisons++;
    const want = JSON.stringify({ number: ts.number, ...Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, ts.snapshot[k]])), lines: ts.snapshot.lines });
    const got = JSON.stringify({ number: inv.invoice_number, ...Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, inv[k]])), lines });
    if (want !== got) differences.push(`${label}: the snapshot differs\n  ts  ${want}\n  sql ${got}`);
    return res.data as string;
  };
  const LINES: Charge[] = [
    { kind: "linehaul", amount_cents: 245_000, description: "Flat rate" },
    { kind: "fuel_surcharge", amount_cents: 38_475, description: null },
    { kind: "lumper", amount_cents: 15_000, description: "Receipt 8812" },
  ];
  await invoiceStep("invoice a load not delivered", await newLoad(), null);
  await invoiceStep("invoice a delivered load not ready to bill", await billable(PD, LINES, false), null);
  await invoiceStep("invoice a load without charges", await billable(PD, []), null);
  await invoiceStep("invoice a load whose charges are zero", await billable(PD, [{ kind: "misc", amount_cents: 0, description: null }]), null);
  // Each of these is meant to issue an invoice: a scenario that stops short compares nothing.
  const issued = (label: string, id: string | null) => {
    comparisons++;
    if (id === null) differences.push(`${label}: meant to issue an invoice, both sides refused`);
  };
  /** A step meant to be refused with `want` by the papers rule: both sides must agree (invoiceStep), and on this code. */
  const refusedFor = async (label: string, id: string, want: string) => {
    comparisons++;
    const ts = await tsInvoice(id, todayIn(room.timezone));
    if (ts.code !== want) differences.push(`${label}: meant to be refused with ${want}, TypeScript says ${ts.code ?? "ok"}`);
    await invoiceStep(label, id, null);
  };
  // Company rules (2026-11-16): the papers. Both sides refuse with the same code at each stage, then issue once all three count.
  const paperless = await billable(PD, LINES, true, false);
  await refusedFor("invoice a load without any paper", paperless, "rate_confirmation_missing");
  await addPapers(paperless, ["rate_confirmation"], "pending");
  await addPapers(paperless, ["bol"], "rejected");
  await refusedFor("invoice with a pending rate confirmation and a rejected BOL", paperless, "bol_missing");
  await addPapers(paperless, ["bol"], "pending");
  await refusedFor("invoice without a POD", paperless, "pod_missing");
  must(await svc.from("load_documents").update({ archived_at: new Date().toISOString() }).eq("load_id", paperless).eq("kind", "rate_confirmation").select("id"), "archive the rate confirmation");
  await addPapers(paperless, ["pod"]);
  await refusedFor("invoice with the rate confirmation archived", paperless, "rate_confirmation_missing");
  await addPapers(paperless, ["rate_confirmation"]);
  issued("invoice once the three papers count", await invoiceStep("invoice once the three papers count", paperless, null));
  const multi = await billable(PPDD, LINES);
  await invoiceStep("invoice dated tomorrow", multi, todayIn(room.timezone, new Date(Date.now() + 86_400_000)));
  await invoiceStep("invoice dated before the delivery", multi, todayIn(room.timezone, new Date(Date.now() - 86_400_000)));
  const first = await invoiceStep("invoice a two-pickup two-delivery load", multi, null);
  await invoiceStep("invoice it again while billed", multi, null);
  issued("invoice a two-pickup two-delivery load", first);
  if (first) {
    const l = (await read(multi)).load;
    must(await db.rpc("invoice_void", { p_org: org, p_invoice_id: first, p_expected_updated_at: l.updated_at, p_reason: "Parity" }), "void");
    issued("reissue after a void", await invoiceStep("reissue after a void (the -2 suffix)", multi, null));
  }
  // 0047: a cancelled load is invoiced for its TONU: without one, without the rate confirmation, then issued.
  const addCharge = async (id: string, kind: ChargeKind, cents: number) => {
    const pending = must(await db.rpc("pending_charge_add", { p_org: org, p_load_id: id, p_kind: kind, p_amount_cents: cents, p_description: null }), "pending charge") as string;
    must(await db.rpc("pending_charge_decide", { p_org: org, p_id: pending, p_approve: true }), "approve the charge");
  };
  const cancelledWith = async (lines: Charge[]) => {
    const id = await newLoad();
    for (const c of lines) await addCharge(id, c.kind, c.amount_cents);
    const l = (await read(id)).load;
    must(await db.rpc("cancel_load", { p_org: org, p_load_id: id, p_expected_updated_at: l.updated_at, p_note: "Parity" }), "cancel");
    return id;
  };
  await invoiceStep("invoice a cancelled load without a TONU", await cancelledWith([{ kind: "lumper", amount_cents: 15_000, description: null }]), null);
  const tonuLoad = await cancelledWith([{ kind: "lumper", amount_cents: 15_000, description: null }]);
  await addCharge(tonuLoad, "tonu", 20_000);
  await refusedFor("invoice a TONU without the rate confirmation", tonuLoad, "rate_confirmation_missing");
  await addPapers(tonuLoad, ["rate_confirmation"]);
  issued("invoice a cancelled load's TONU", await invoiceStep("invoice a cancelled load's TONU", tonuLoad, null));
  // The customer's terms and the room's default.
  must(await svc.from("customers").update({ payment_terms_days: 45, address_line1: "9 Grain Rd", city: "Gary", state: "IN", zip: "46402", mc_number: "451230", billing_email: "ap@parity.test" }).eq("id", fx.customer).select("id"), "customer terms");
  must(await svc.from("accounting_settings").insert({ organization_id: org, default_payment_terms_days: 15, carrier_details: "Parity Carrier LLC\nMC 000000", remit_to: "Parity Factor LLC\nPO Box 1", invoice_footer: "Parity footer" }).select("id"), "settings");
  issued("invoice with the customer's own terms", await invoiceStep("invoice with the customer's own terms", await billable(PD, LINES), null));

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

  // 7. Trip days (0051, colleague point 6): load_trip_days against the planner's tripDays on the same
  // load's planner_load_list row, in the room's zone (multi-stop, a span across midnight; every stop has an
  // appointment_start, so a load without dates cannot exist). The view answers only a member (module_org_ids), so it is read as the user. The board marks and offers what the server refuses only while these agree.
  scenarios++;
  const zone = (must(await svc.from("organizations").select("timezone").eq("id", org).single(), "room zone") as { timezone: string }).timezone;
  type TimedStop = { type: StopType; place: string; start: string; end?: string | null };
  const timed = async (stops: TimedStop[]) =>
    must(
      await db.rpc("save_load", {
        p_org: org, p_load_id: null, p_expected_updated_at: null, p_load: { customer_id: fx.customer, load_type: "spot" },
        p_stops: stops.map((x) => ({ id: null, stop_type: x.type, place_id: x.place, appointment_start: x.start, appointment_end: x.end ?? null, reference: null, notes: null })),
        p_charges: [],
      }),
      "save_load (trip days)",
    ) as string;
  const tripDaysCase = async (label: string, stops: TimedStop[]) => {
    const id = await timed(stops);
    const raw = must(await svc.rpc("load_trip_days", { p_org: org, p_load: id }), `load_trip_days ${label}`) as unknown;
    const sql = (Array.isArray(raw) ? raw[0] : raw) as { first_day: string | null; last_day: string | null } | undefined;
    const row = must(await db.from("planner_load_list").select("trip_start, trip_end").eq("organization_id", org).eq("id", id).single(), `planner row ${label}`) as { trip_start: string | null; trip_end: string | null };
    const ts = tripDays(row, zone);
    comparisons++;
    const a = JSON.stringify(ts === null ? null : [ts.from, ts.to]);
    const b = JSON.stringify(sql?.first_day == null && sql?.last_day == null ? null : [sql?.first_day ?? null, sql?.last_day ?? null]);
    if (a !== b) differences.push(`trip days "${label}": TypeScript ${a}, SQL ${b}`);
  };
  await tripDaysCase("multi-stop", [
    { type: "pickup", place: fx.p[0], start: "2030-01-01T15:00:00Z" },
    { type: "pickup", place: fx.p[1], start: "2030-01-01T18:00:00Z" },
    { type: "delivery", place: fx.d[0], start: "2030-01-03T16:00:00Z" },
    { type: "delivery", place: fx.d[1], start: "2030-01-04T20:00:00Z", end: "2030-01-05T03:00:00Z" },
  ]);
  await tripDaysCase("a span across midnight", [
    { type: "pickup", place: fx.p[0], start: "2030-01-01T14:00:00Z" },
    { type: "delivery", place: fx.d[0], start: "2030-01-02T05:30:00Z" },
  ]);
}

let exitCode = 0;
/** Removes this run's room and user, or (with nulls) every leftover `qa-parity` room and auth user of an interrupted run. */
const cleanup = async (orgId: string | null, userId: string | null) => {
  const rooms = orgId ? [orgId] : (must(await svc.from("organizations").select("id").like("name", `${PREFIX} %`), "list rooms") as { id: string }[]).map((r) => r.id);
  // Maintenance (Phase 8): repair orders name trucks and trailers, so they (history first) go before the units.
  for (const T of ["repair_order_events", "repair_orders", "repair_order_number_counters", "invoice_lines", "invoices", "accounting_settings", "load_status_events", "load_documents", "load_pending_charges", "load_charges", "load_stops", "loads", "equipment_assignments", "drivers", "trucks", "trailers", "places", "customers"]) {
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
