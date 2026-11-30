// Parity of the payroll rule (Phase 10): the same scenarios through the pure
// TypeScript functions (src/lib/payroll/week.ts: weekOfInstant, inWeek;
// calc.ts: buildSettlement, escrowContribution; status-machine.ts: approve,
// markPaid, markSent, voidSettlement) and the database (migration 0015:
// settlement_build and settlement_fill, settlement_recalculate,
// settlement_approve, settlement_mark_paid, settlement_mark_sent,
// settlement_void), compared after every step: which loads a week takes
// (around midnight Monday and across both DST nights), every line (kind,
// load, item, formula and amount, rounded half up), the totals and the week's
// figures, escrow up to its target over several weeks, and the states'
// refusal codes; and (migration 0024, QA MON-2/MON-3) the window a one-off
// amount may be dated in (week.ts itemDateWindow) and the most an escrow
// refund may be (calc.ts escrowRefundRoom), both for a client's write.
//
// Runs against the LOCAL stack only (part of `npm run qa:rls`), in a throwaway
// room it deletes afterwards. Prints one line per difference and a summary.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "../src/lib/accounting/dates";
import { todayIn } from "../src/lib/format/datetime";
import { buildSettlement, escrowRefundRoom, type ItemInput, type LoadInput, type PayTermsInput } from "../src/lib/payroll/calc";
import { approve, markPaid, markSent, voidSettlement, type MachineSettlement } from "../src/lib/payroll/status-machine";
import { inWeek, itemDateWindow, payDayOf, weekStartOf } from "../src/lib/payroll/week";

process.loadEnvFile(".env.local");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!URL_ || !PUBLISHABLE || !SERVICE) {
  console.error("qa:payroll-parity needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY (npm run env:local).");
  process.exit(1);
}
const host = new URL(URL_).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`qa:payroll-parity refuses to run against ${host}: only localhost or 127.0.0.1.`);
  process.exit(1);
}

const PREFIX = "qa-pparity";
const RUN = randomBytes(4).toString("hex");
const TZ = "America/Chicago";
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const svc = createClient(URL_, SERVICE, opts);

type Res = { data?: unknown; error: { code?: string; message: string } | null };
type Fx = { org: string; customer: string; pickup: string; delivery: string; truck: string };

let comparisons = 0;
let scenarios = 0;
const differences: string[] = [];

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}

let seq = 0;
const newDriver = async (fx: Fx) =>
  (must(await svc.from("drivers").insert({ organization_id: fx.org, driver_number: `PP-${++seq}`, first_name: "Parity", last_name: `Driver ${seq}`, status: "active" }).select("id").single(), "driver") as { id: string }).id;

const setTerms = async (fx: Fx, driver: string, t: PayTermsInput) =>
  must(await svc.from("driver_pay_terms").upsert({ organization_id: fx.org, driver_id: driver, ...t }, { onConflict: "organization_id,driver_id" }).select("id"), "terms");

type LoadSpec = { at: string; loaded: number | null; empty: number | null; linehaul?: number; fsc?: number; detention?: number };
async function newLoad(fx: Fx, driver: string, l: LoadSpec, coDriver: string | null = null): Promise<string> {
  const id = (must(
    await svc.from("loads").insert({ organization_id: fx.org, customer_id: fx.customer, driver_id: driver, co_driver_id: coDriver, truck_id: fx.truck, status: "delivered", delivered_at: l.at, loaded_mi: l.loaded, empty_mi: l.empty }).select("id").single(),
    "load",
  ) as { id: string }).id;
  must(
    await svc.from("load_stops").insert([
      { organization_id: fx.org, load_id: id, sequence: 1, stop_type: "pickup", place_id: fx.pickup, appointment_start: "2024-01-01T14:00:00Z" },
      { organization_id: fx.org, load_id: id, sequence: 2, stop_type: "delivery", place_id: fx.delivery, appointment_start: "2024-01-02T14:00:00Z" },
    ]).select("id"),
    "stops",
  );
  for (const [kind, cents] of [["linehaul", l.linehaul], ["fuel_surcharge", l.fsc], ["detention", l.detention]] as const) {
    if (cents) must(await svc.from("load_charges").insert({ organization_id: fx.org, load_id: id, kind, amount_cents: cents }).select("id"), "charge");
  }
  return id;
}

/** What the TypeScript rule reads, from the database: the delivered loads of the week the driver drove (either seat, 0042) not on a live line of theirs in another settlement than `except`, with their charge sums. */
async function loadInputs(fx: Fx, driver: string, week: string, except: string | null = null): Promise<LoadInput[]> {
  const loads = must(await svc.from("loads").select("id, load_number, delivered_at, loaded_mi, empty_mi, status").eq("organization_id", fx.org).or(`driver_id.eq.${driver},co_driver_id.eq.${driver}`), "loads") as (LoadInput & { status: string })[];
  const out: LoadInput[] = [];
  for (const l of loads) {
    if (l.status !== "delivered" || !inWeek(l.delivered_at, week, TZ)) continue;
    const live = must(await svc.from("driver_settlement_lines").select("settlement_id").eq("load_id", l.id).eq("driver_id", driver).eq("is_live", true), "live lines") as { settlement_id: string }[];
    if (live.some((x) => x.settlement_id !== except)) continue;
    const charges = must(await svc.from("load_charges").select("kind, amount_cents").eq("load_id", l.id), "charges") as { kind: string; amount_cents: number }[];
    const sum = (k: string) => charges.filter((c) => c.kind === k).reduce((a, c) => a + c.amount_cents, 0);
    out.push({ id: l.id, load_number: l.load_number, delivered_at: l.delivered_at, loaded_mi: l.loaded_mi, empty_mi: l.empty_mi, linehaul_cents: sum("linehaul"), fuel_surcharge_cents: sum("fuel_surcharge"), detention_cents: sum("detention") });
  }
  return out;
}

async function itemInputs(fx: Fx, driver: string, settlement: string | null): Promise<ItemInput[]> {
  const rows = must(
    await svc.from("driver_pay_items").select("id, kind, item_on, amount_cents, created_at, settlement_id, archived_at").eq("organization_id", fx.org).eq("driver_id", driver),
    "items",
  ) as (ItemInput & { settlement_id: string | null; archived_at: string | null })[];
  return rows
    .filter((i) => i.archived_at === null && (i.settlement_id === null || i.settlement_id === settlement))
    .map((i) => ({ id: i.id, kind: i.kind, item_on: i.item_on, amount_cents: i.amount_cents, created_at: i.created_at, attached: i.settlement_id !== null }));
}

const balanceOf = async (db: SupabaseClient, fx: Fx, driver: string) => Number(must(await db.rpc("driver_escrow_balance", { p_org: fx.org, p_driver_id: driver }), "balance"));

const LINE = "kind, load_id, pay_item_id, quantity, rate_mills, pay_percent, base_cents, amount_cents";
const lineShape = (l: { kind: string; load_id: string | null; pay_item_id: string | null; quantity: number | null; rate_mills: number | null; pay_percent: number | null; base_cents: number | null; amount_cents: number }) =>
  JSON.stringify([l.kind, l.load_id, l.pay_item_id, l.quantity === null ? null : Number(l.quantity), l.rate_mills, l.pay_percent === null ? null : Number(l.pay_percent), l.base_cents, l.amount_cents]);

/** Compares a settlement the database built or rebuilt with what buildSettlement says from the same inputs (read before the call). */
async function compareSettlement(label: string, settlementId: string | null, want: ReturnType<typeof buildSettlement> | null) {
  comparisons++;
  if (settlementId === null || want === null) {
    if ((settlementId === null) !== (want === null)) differences.push(`${label}: TypeScript ${want ? "builds" : "builds nothing"}, SQL ${settlementId ? "builds" : "builds nothing"}`);
    return;
  }
  const lines = must(await svc.from("driver_settlement_lines").select(LINE).eq("settlement_id", settlementId).order("sequence"), "lines") as Parameters<typeof lineShape>[0][];
  const ts = want.lines.map(lineShape);
  const sql = lines.map(lineShape);
  if (JSON.stringify(ts) !== JSON.stringify(sql)) differences.push(`${label}: lines differ\n  ts  ${ts.join(" ")}\n  sql ${sql.join(" ")}`);
  const s = must(await svc.from("driver_settlements").select("*").eq("id", settlementId).single(), "settlement") as Record<string, number>;
  const got = [s.gross_cents, s.adjustments_cents, s.earnings_cents, s.deductions_cents, s.net_cents, s.loads_count, Number(s.loaded_mi), Number(s.empty_mi), s.linehaul_cents, s.fuel_surcharge_cents, s.detention_cents];
  const t = want.totals;
  const f = want.figures;
  const exp = [t.gross_cents, t.adjustments_cents, t.earnings_cents, t.deductions_cents, t.net_cents, f.loads_count, f.loaded_mi, f.empty_mi, f.linehaul_cents, f.fuel_surcharge_cents, f.detention_cents];
  if (JSON.stringify(got) !== JSON.stringify(exp)) differences.push(`${label}: totals differ\n  ts  ${JSON.stringify(exp)}\n  sql ${JSON.stringify(got)}`);
}

/** Builds `week` for `driver` both ways: TypeScript from the inputs as they stand, then settlement_build. Returns the new settlement. */
async function buildBoth(db: SupabaseClient, fx: Fx, label: string, driver: string, terms: PayTermsInput, week: string): Promise<string | null> {
  scenarios++;
  const loads = await loadInputs(fx, driver, week);
  const items = (await itemInputs(fx, driver, null)).filter((i) => !i.attached);
  const balance = await balanceOf(db, fx, driver);
  const payOn = payDayOf(week);
  const hasWork = loads.length > 0 || items.some((i) => i.item_on <= payOn);
  const want = hasWork ? buildSettlement({ terms, loads, items, escrowBalance: balance, payOn }) : null;
  const made = must(await db.rpc("settlement_build", { p_org: fx.org, p_week_start: week }), `${label}: build`) as { settlement_id: string; driver_id: string }[];
  const id = made.find((m) => m.driver_id === driver)?.settlement_id ?? null;
  await compareSettlement(label, id, want);
  return id;
}

const read = async (id: string) => must(await svc.from("driver_settlements").select("id, status, week_end, sent_at, paid_on, updated_at").eq("id", id).single(), "settlement") as MachineSettlement & { id: string; updated_at: string };
const machineShape = (s: MachineSettlement) => JSON.stringify([s.status, s.paid_on, s.sent_at !== null]);

function compareState(label: string, want: { ok: true; settlement: MachineSettlement } | { ok: false; code: string }, res: Res, before: MachineSettlement, after: MachineSettlement) {
  comparisons++;
  const got = res.error ? res.error.message : null;
  const code = want.ok ? null : want.code;
  if (got !== code) differences.push(`${label}: TypeScript says ${code ?? "ok"}, SQL says ${got ?? "ok"}`);
  const expected = want.ok ? want.settlement : before;
  if (machineShape(expected) !== machineShape(after)) differences.push(`${label}: state differs\n  ts  ${machineShape(expected)}\n  sql ${machineShape(after)}`);
}

const PER_MILE: PayTermsInput = { pay_method: "per_mile", loaded_rate_mills: 620, empty_rate_mills: 300, pay_percent: null, percent_includes_fuel: false, detention_share_pct: 50, escrow_weekly_cents: 0, escrow_target_cents: null };
const PERCENT: PayTermsInput = { pay_method: "percent", loaded_rate_mills: null, empty_rate_mills: null, pay_percent: 27.5, percent_includes_fuel: false, detention_share_pct: 0, escrow_weekly_cents: 0, escrow_target_cents: null };

async function main(db: SupabaseClient, fx: Fx) {
  const today = todayIn(TZ);
  let w = "2024-01-02"; // a Tuesday; each scenario takes the next week
  const nextWeek = () => {
    const x = w;
    w = addDays(w, 7);
    return x;
  };

  // 1. The rule of a line, rounded half up: per mile, percent with and without fuel, empty miles, detention, missing miles.
  const lineScenarios: [string, PayTermsInput, LoadSpec[]][] = [
    ["per mile, empty and detention", PER_MILE, [{ at: "", loaded: 412.3, empty: 48, linehaul: 260_000, fsc: 34_500, detention: 22_500 }]],
    ["per mile, half cents", { ...PER_MILE, loaded_rate_mills: 30, empty_rate_mills: 10, detention_share_pct: 33.33 }, [{ at: "", loaded: 12.5, empty: 0.5, linehaul: 1, detention: 333 }, { at: "", loaded: 0.1, empty: 0.4, detention: 101 }]],
    ["per mile, no miles, empty miles unpaid, no detention share", { ...PER_MILE, empty_rate_mills: null, detention_share_pct: 0 }, [{ at: "", loaded: null, empty: 30, linehaul: 100_000, detention: 5_000 }]],
    ["percent of linehaul", PERCENT, [{ at: "", loaded: 300, empty: 20, linehaul: 260_000, fsc: 34_500, detention: 22_500 }]],
    ["percent with fuel, half cent up", { ...PERCENT, percent_includes_fuel: true }, [{ at: "", loaded: 300, empty: 0, linehaul: 260_000, fsc: 34_500 }]],
    ["percent of odd bases", { ...PERCENT, pay_percent: 0.5, empty_rate_mills: 70, detention_share_pct: 12.25 }, [{ at: "", loaded: 1, empty: 0.7, linehaul: 101, detention: 99 }, { at: "", loaded: 1, empty: 0, linehaul: 99 }, { at: "", loaded: 2, empty: 0, linehaul: 0 }]],
    ["percent of nothing", { ...PERCENT, pay_percent: 100 }, [{ at: "", loaded: 5, empty: 0 }]],
    // Owner decision 2026-11-17: rates with a fraction of a cent (mills), rounded to the cent half up as the percent rule.
    ["per mile at $0.625", { ...PER_MILE, loaded_rate_mills: 625, empty_rate_mills: 325 }, [{ at: "", loaded: 412.3, empty: 48.1, linehaul: 260_000 }]],
    ["per mile at $0.645", { ...PER_MILE, loaded_rate_mills: 645, empty_rate_mills: 5 }, [{ at: "", loaded: 1_234.5, empty: 0.9, linehaul: 100_000 }]],
    ["per mile at $0.005, half-cent ties", { ...PER_MILE, loaded_rate_mills: 5, empty_rate_mills: 5 }, [{ at: "", loaded: 1, empty: 3, linehaul: 1 }, { at: "", loaded: 0.9, empty: 0.1, linehaul: 1 }, { at: "", loaded: 11, empty: 0.3 }]],
    ["per mile, a large mileage", { ...PER_MILE, loaded_rate_mills: 9_999, empty_rate_mills: 10_000 }, [{ at: "", loaded: 9_999.9, empty: 9_876.5, linehaul: 1 }]],
  ];
  for (const [label, terms, loads] of lineScenarios) {
    const week = nextWeek();
    const driver = await newDriver(fx);
    await setTerms(fx, driver, terms);
    let h = 14;
    for (const l of loads) await newLoad(fx, driver, { ...l, at: `${addDays(week, 1)}T${String(h++).padStart(2, "0")}:00:00Z` });
    await buildBoth(db, fx, label, driver, terms, week);
  }

  // 2. Which loads a week takes: around Monday midnight in Chicago and across both DST nights (weeks of 167 and 169 hours).
  for (const [label, week, instants] of [
    ["standard week", "2025-01-14", ["2025-01-14T05:59:59Z", "2025-01-14T06:00:00Z", "2025-01-21T05:59:59Z", "2025-01-21T06:00:00Z"]],
    ["spring forward week", "2025-03-04", ["2025-03-04T05:59:59Z", "2025-03-04T06:00:00Z", "2025-03-09T07:59:59Z", "2025-03-09T08:00:00Z", "2025-03-11T04:59:59Z", "2025-03-11T05:00:00Z"]],
    ["fall back week", "2025-10-28", ["2025-10-28T04:59:59Z", "2025-10-28T05:00:00Z", "2025-11-02T06:30:00Z", "2025-11-02T07:30:00Z", "2025-11-04T05:59:59Z", "2025-11-04T06:00:00Z"]],
  ] as const) {
    const driver = await newDriver(fx);
    await setTerms(fx, driver, PER_MILE);
    let mi = 100;
    for (const at of instants) await newLoad(fx, driver, { at, loaded: mi++, empty: 0, linehaul: 10_000 });
    const id = await buildBoth(db, fx, label, driver, PER_MILE, week);
    // The loads each side puts in the week, by the TypeScript week of the instant too.
    comparisons++;
    const sqlLoads = id ? (must(await svc.from("driver_settlement_lines").select("load_id").eq("settlement_id", id).eq("kind", "load_pay"), "lines") as { load_id: string }[]).length : 0;
    const tsLoads = instants.filter((at) => inWeek(at, week, TZ)).length;
    if (sqlLoads !== tsLoads) differences.push(`${label}: TypeScript puts ${tsLoads} loads in the week, SQL ${sqlLoads}`);
  }

  // 3. Items and escrow over several weeks: waiting items by pay day, the weekly contribution up to the target, a refund lowering the balance.
  {
    const terms: PayTermsInput = { ...PER_MILE, escrow_weekly_cents: 5_000, escrow_target_cents: 12_000 };
    const driver = await newDriver(fx);
    await setTerms(fx, driver, terms);
    const weeks = [nextWeek(), nextWeek(), nextWeek(), nextWeek(), nextWeek()];
    for (const week of weeks) await newLoad(fx, driver, { at: `${addDays(week, 2)}T18:00:00Z`, loaded: 250.5, empty: 12.3, linehaul: 120_000 });
    const item = async (kind: string, day: string, cents: number) =>
      must(await svc.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: driver, kind, item_on: day, amount_cents: cents }).select("id"), "item");
    await item("advance", addDays(weeks[0], 1), 20_000);
    await item("fine", payDayOf(weeks[0]), 2_500); // on the pay day: taken
    await item("bonus", addDays(payDayOf(weeks[0]), 1), 10_000); // the day after: the next week
    await item("reimbursement", addDays(weeks[1], 3), 8_500);
    await item("escrow_refund", addDays(weeks[3], 1), 4_000);
    await item("deduction", addDays(weeks[3], 1), 1_234);
    for (const [i, week] of weeks.entries()) await buildBoth(db, fx, `escrow week ${i + 1}`, driver, terms, week);
  }

  // 4. Recalculate a draft with new terms: it keeps its items and takes newly waiting ones.
  {
    const driver = await newDriver(fx);
    await setTerms(fx, driver, PER_MILE);
    const week = nextWeek();
    await newLoad(fx, driver, { at: `${addDays(week, 1)}T18:00:00Z`, loaded: 333.3, empty: 33.3, linehaul: 150_000, detention: 7_777 });
    const id = await buildBoth(db, fx, "recalculate: first build", driver, PER_MILE, week);
    if (id) {
      // An item added on the draft, dated after its pay day, and a waiting one dated before it.
      const s0 = await read(id);
      must(await db.rpc("settlement_add_item", { p_org: fx.org, p_id: id, p_expected_updated_at: s0.updated_at, p_kind: "bonus", p_item_on: addDays(payDayOf(week), 20), p_amount_cents: 1_111 }), "add item");
      must(await svc.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: driver, kind: "advance", item_on: week, amount_cents: 999 }).select("id"), "waiting item");
      const terms: PayTermsInput = { ...PERCENT, pay_percent: 31.17, percent_includes_fuel: true, detention_share_pct: 66.67, empty_rate_mills: 110, escrow_weekly_cents: 3_000, escrow_target_cents: null };
      await setTerms(fx, driver, terms);
      scenarios++;
      const want = buildSettlement({
        terms,
        loads: await loadInputs(fx, driver, week, id),
        items: await itemInputs(fx, driver, id),
        escrowBalance: (await balanceOf(db, fx, driver)) - (await escrowOf(id)),
        payOn: payDayOf(week),
      });
      const s1 = await read(id);
      must(await db.rpc("settlement_recalculate", { p_org: fx.org, p_id: id, p_expected_updated_at: s1.updated_at }), "recalculate");
      await compareSettlement("recalculate: new terms", id, want);
    }
  }

  // 5. The states: approve, mark paid, mark sent, void; each refusal and the state after it.
  {
    const driver = await newDriver(fx);
    await setTerms(fx, driver, PER_MILE);
    const week = nextWeek();
    await newLoad(fx, driver, { at: `${addDays(week, 1)}T18:00:00Z`, loaded: 100, empty: 0, linehaul: 50_000 });
    const id = (await buildBoth(db, fx, "states: build", driver, PER_MILE, week))!;
    const step = async (label: string, fn: string, args: Record<string, unknown>, ts: (s: MachineSettlement) => { ok: true; settlement: MachineSettlement } | { ok: false; code: string }) => {
      scenarios++;
      const before = await read(id);
      const want = ts(before);
      const res = (await db.rpc(fn, { p_org: fx.org, p_id: id, p_expected_updated_at: before.updated_at, ...args })) as Res;
      const after = await read(id);
      // markSent's instant is the database's own: compare whether it is set.
      compareState(label, want.ok && fn === "settlement_mark_sent" ? { ok: true, settlement: { ...want.settlement, sent_at: after.sent_at } } : want, res, before, after);
    };
    const now = new Date().toISOString();
    await step("draft: mark sent", "settlement_mark_sent", {}, (s) => markSent(s, now));
    await step("draft: mark paid", "settlement_mark_paid", { p_paid_on: today, p_method: "ach" }, (s) => markPaid(s, { paid_on: today, method: "ach" }, today));
    await step("draft: approve", "settlement_approve", {}, (s) => approve(s, today));
    await step("approved: approve", "settlement_approve", {}, (s) => approve(s, today));
    const end = addDays(week, 6);
    for (const [label, paidOn, method, ref] of [
      ["paid on the Monday", end, "ach", null],
      ["paid tomorrow", addDays(today, 1), "ach", null],
      ["paid by wire", addDays(end, 1), "wire", null],
      ["reference too long", addDays(end, 1), "check", "r".repeat(101)],
      ["paid on the Tuesday after", addDays(end, 1), "check", " 4411 "],
    ] as const) {
      await step(`approved: ${label}`, "settlement_mark_paid", { p_paid_on: paidOn, p_method: method, p_reference: ref }, (s) => markPaid(s, { paid_on: paidOn, method, reference: ref }, today));
    }
    await step("paid: mark sent", "settlement_mark_sent", {}, (s) => markSent(s, now));
    await step("paid: mark sent again", "settlement_mark_sent", {}, (s) => markSent(s, now));
    await step("paid: void without a note", "settlement_void", { p_note: "  " }, (s) => voidSettlement(s, "  "));
    await step("paid: void with a note too long", "settlement_void", { p_note: "v".repeat(501) }, (s) => voidSettlement(s, "v".repeat(501)));
    await step("paid: void", "settlement_void", { p_note: "Wrong rate" }, (s) => voidSettlement(s, "Wrong rate"));
    await step("void: void", "settlement_void", { p_note: "Again" }, (s) => voidSettlement(s, "Again"));
    await step("void: approve", "settlement_approve", {}, (s) => approve(s, today));
    // The voided week is built again from the same loads.
    await buildBoth(db, fx, "states: rebuild after void", driver, PER_MILE, week);
    // The week of today has not ended: approve is refused both ways.
    const current = weekStartOf(today);
    const d2 = await newDriver(fx);
    await setTerms(fx, d2, PER_MILE);
    must(await svc.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: d2, kind: "bonus", item_on: current, amount_cents: 100 }).select("id"), "current item");
    const cur = await buildBoth(db, fx, "current week: build", d2, PER_MILE, current);
    if (cur) {
      scenarios++;
      const before = await read(cur);
      const res = (await db.rpc("settlement_approve", { p_org: fx.org, p_id: cur, p_expected_updated_at: before.updated_at })) as Res;
      compareState("current week: approve", approve(before, today), res, before, await read(cur));
    }
  }

  // 6. A one-off amount's day window and an escrow refund's ceiling (migration 0024).
  await itemRules(db, fx, nextWeek());

  // 7. A team load (0042, decision 265).
  await teamPay(db, fx, nextWeek());
}

/**
 * 7. A team load (0042, decision 265): one build pays each driver at their own
 * terms for all the miles, both settlements match buildSettlement, each driver
 * has exactly their own live lines of the load, and a second build adds none.
 */
async function teamPay(db: SupabaseClient, fx: Fx, week: string) {
  scenarios++;
  const a = await newDriver(fx);
  const b = await newDriver(fx);
  const ta: PayTermsInput = { ...PER_MILE, loaded_rate_mills: 600, empty_rate_mills: 500, detention_share_pct: 0 };
  const tb: PayTermsInput = { ...PER_MILE, loaded_rate_mills: 550, empty_rate_mills: null, detention_share_pct: 0 };
  await setTerms(fx, a, ta);
  await setTerms(fx, b, tb);
  const load = await newLoad(fx, a, { at: `${addDays(week, 1)}T18:00:00Z`, loaded: 500, empty: 50, linehaul: 300_000 }, b);
  const payOn = payDayOf(week);
  const crew: [string, string, PayTermsInput][] = [["driver", a, ta], ["co-driver", b, tb]];
  const wants = [];
  for (const [, d, t] of crew) wants.push(buildSettlement({ terms: t, loads: await loadInputs(fx, d, week), items: [], escrowBalance: await balanceOf(db, fx, d), payOn }));
  const made = must(await db.rpc("settlement_build", { p_org: fx.org, p_week_start: week }), "team: build") as { settlement_id: string; driver_id: string }[];
  for (const [i, [who, d]] of crew.entries()) await compareSettlement(`team load: the ${who}`, made.find((m) => m.driver_id === d)?.settlement_id ?? null, wants[i]);
  const liveLines = async () =>
    (must(await svc.from("driver_settlement_lines").select("driver_id, kind, amount_cents").eq("load_id", load).eq("is_live", true), "team lines") as { driver_id: string; kind: string; amount_cents: number }[])
      .map((l) => `${l.driver_id === a ? "A" : l.driver_id === b ? "B" : "?"}:${l.kind}:${l.amount_cents}`)
      .sort()
      .join(" ");
  const want = "A:empty_miles:2500 A:load_pay:30000 B:load_pay:27500";
  comparisons++;
  const first = await liveLines();
  if (first !== want) differences.push(`team load: live lines\n  want ${want}\n  got  ${first}`);
  const again = must(await db.rpc("settlement_build", { p_org: fx.org, p_week_start: week }), "team: build again") as { driver_id: string }[];
  comparisons++;
  const second = await liveLines();
  if (again.some((m) => m.driver_id === a || m.driver_id === b) || second !== want) differences.push(`team load: a second build changed the lines: ${second}`);
}

/** One write both sides judge: TypeScript says ok or the code, SQL answers; a difference is recorded. */
function compareRefusal(label: string, want: string | null, res: Res) {
  comparisons++;
  const got = res.error ? res.error.message : null;
  if (got !== want) differences.push(`${label}: TypeScript says ${want ?? "ok"}, SQL says ${got ?? "ok"}`);
}

/**
 * 6. A one-off amount's day and an escrow refund (migration 0024), written by
 * the client: the day just inside and just outside each end of its window, on
 * a draft and waiting; a refund of exactly what the balance allows and one
 * cent more, on a draft and waiting.
 */
async function itemRules(db: SupabaseClient, fx: Fx, week: string) {
  const today = todayIn(TZ);
  const driver = await newDriver(fx);
  const terms: PayTermsInput = { ...PER_MILE, escrow_weekly_cents: 4_000, escrow_target_cents: null };
  await setTerms(fx, driver, terms);
  await newLoad(fx, driver, { at: `${addDays(week, 1)}T18:00:00Z`, loaded: 100, empty: 0, linehaul: 50_000 });
  const id = await buildBoth(db, fx, "item rules: build", driver, terms, week);
  if (!id) return;
  scenarios++;
  const onDraft = itemDateWindow({ weekStart: week });
  for (const [day, inside] of [[addDays(onDraft.from, -1), false], [onDraft.from, true], [onDraft.to, true], [addDays(onDraft.to, 1), false]] as const) {
    const res = (await db.rpc("settlement_add_item", { p_org: fx.org, p_id: id, p_expected_updated_at: (await read(id)).updated_at, p_kind: "bonus", p_item_on: day, p_amount_cents: 1 })) as Res;
    compareRefusal(`item rules: on the draft dated ${day}`, inside ? null : "item_date_out_of_window", res);
  }
  const waiting = itemDateWindow({ today });
  for (const [day, inside] of [[addDays(waiting.from, -1), false], [waiting.from, true], [waiting.to, true], [addDays(waiting.to, 1), false]] as const) {
    const res = (await db.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: driver, kind: "bonus", item_on: day, amount_cents: 1 }).select("id")) as Res;
    compareRefusal(`item rules: waiting, dated ${day}`, inside ? null : "item_date_out_of_window", res);
  }
  // The draft holds 4,000 of escrow: the room for a refund, then one cent more, waiting and on the draft.
  const waitingRefunds = async () =>
    (must(await svc.from("driver_pay_items").select("amount_cents").eq("driver_id", driver).eq("kind", "escrow_refund").is("settlement_id", null).is("archived_at", null), "refunds") as { amount_cents: number }[]).reduce((a, r) => a + Number(r.amount_cents), 0);
  let room = escrowRefundRoom(await balanceOf(db, fx, driver), await waitingRefunds());
  const over = (await db.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: driver, kind: "escrow_refund", item_on: today, amount_cents: room + 1 }).select("id")) as Res;
  compareRefusal(`item rules: a waiting refund of ${room + 1} cents`, "escrow_refund_over_balance", over);
  const part = Math.floor(room / 2);
  const fits = (await db.from("driver_pay_items").insert({ organization_id: fx.org, driver_id: driver, kind: "escrow_refund", item_on: today, amount_cents: part }).select("id")) as Res;
  compareRefusal(`item rules: a waiting refund of ${part} cents`, part >= 1 ? null : "escrow_refund_over_balance", fits);
  room = escrowRefundRoom(await balanceOf(db, fx, driver), await waitingRefunds());
  for (const [cents, ok] of [[room + 1, false], [room, true]] as const) {
    const res = (await db.rpc("settlement_add_item", { p_org: fx.org, p_id: id, p_expected_updated_at: (await read(id)).updated_at, p_kind: "escrow_refund", p_item_on: addDays(week, 2), p_amount_cents: cents })) as Res;
    compareRefusal(`item rules: a refund of ${cents} cents on the draft`, ok && cents >= 1 ? null : cents < 1 ? "invalid_input" : "escrow_refund_over_balance", res);
  }
}

/** The escrow a settlement holds now (minus its escrow lines), left out of the balance its rebuild sees. */
async function escrowOf(settlementId: string): Promise<number> {
  const lines = must(await svc.from("driver_settlement_lines").select("kind, amount_cents").eq("settlement_id", settlementId).in("kind", ["escrow", "escrow_refund"]), "escrow lines") as { amount_cents: number }[];
  return -lines.reduce((a, l) => a + l.amount_cents, 0);
}

let exitCode = 0;
/** Removes this run's room and user, or (with nulls) every leftover room and auth user of an interrupted run. */
const cleanup = async (orgId: string | null, userId: string | null) => {
  const rooms = orgId ? [orgId] : (must(await svc.from("organizations").select("id").like("name", `${PREFIX} %`), "list rooms") as { id: string }[]).map((r) => r.id);
  for (const T of [
    "driver_settlement_lines", "driver_pay_items", "driver_settlements", "settlement_number_counters", "driver_pay_terms",
    "load_charges", "load_stops", "load_status_events", "loads", "drivers", "trucks", "places", "customers",
  ]) {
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
    const created = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "QA Payroll Parity" } });
    if (created.error) throw new Error(created.error.message);
    userId = created.data.user.id;
    org = (must(await svc.from("organizations").insert({ name: `${PREFIX} ${RUN}`, timezone: TZ }).select("id").single(), "room") as { id: string }).id;
    must(await svc.from("organization_members").insert({ organization_id: org, user_id: userId, is_owner: true }).select("id"), "membership");
    const db = createClient(URL_, PUBLISHABLE, opts);
    const signIn = await db.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(signIn.error.message);
    const one = async (T: string, row: Record<string, unknown>) => (must(await svc.from(T).insert({ organization_id: org, ...row }).select("id").single(), T) as { id: string }).id;
    const fx: Fx = {
      org,
      customer: await one("customers", { name: "Parity Freight Partners" }),
      pickup: await one("places", { name: "Parity Elevator", address_line1: "1 Grain Rd", city: "Peoria", state: "IL", timezone: TZ, lat: 40.69, lng: -89.59 }),
      delivery: await one("places", { name: "Parity Mill", address_line1: "9 Mill St", city: "Omaha", state: "NE", timezone: TZ, lat: 41.26, lng: -95.93 }),
      truck: await one("trucks", { unit_number: "PP-T1" }),
    };
    await main(db, fx);
  } catch (e) {
    console.error(`qa:payroll-parity stopped: ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  } finally {
    try {
      await cleanup(org, userId);
    } catch (e) {
      console.error(`qa:payroll-parity cleanup failed: ${e instanceof Error ? e.message : String(e)}`);
      exitCode = 1;
    }
  }
  for (const d of differences) console.log(`DIFF ${d}`);
  console.log(`\npayroll parity: ${scenarios} scenarios, ${comparisons} comparisons, ${differences.length} differences`);
  process.exit(differences.length > 0 ? 1 : exitCode);
}

void run();
