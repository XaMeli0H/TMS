// Seed step 8: pay (Phase 10), from scripts/seed-data/payroll.ts.
//
// Pay terms and one-off amounts are written as the screens write them (the
// form's own parsing). Settlements are written with the service key in
// their final state, as the maintenance step writes its repair orders: the
// app's path dates every step now, and these were built, approved and paid
// weeks ago. Their lines come from the pure rule (buildSettlement in
// src/lib/payroll/calc.ts, the rule settlement_fill applies), over the
// room's delivered loads as the loads step left them.
//
// With the twelve weeks of load history (scripts/seed-data/history.ts) that
// is twelve weeks of settlements for most drivers, built the same way.
//
// Every week of delivered loads before today's gets its settlements; today's
// week is left to Build settlements. States by age (planSettlements): older
// weeks paid and marked sent, the newest older one approved, last week's
// drafts with the first driver's approved; one void settlement before the
// paid one of D-109's oldest week (built with an old rate).
//
// Idempotent and never overwriting: terms are added for drivers without any;
// an amount is added once (driver, kind, note); a driver's week that has any
// settlement is left alone.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/accounting/dates";
import { todayIn } from "@/lib/format/datetime";
import { parseDollarsToCents } from "@/lib/format/money";
import { buildSettlement, type ItemInput, type LoadInput, type PayTermsInput } from "@/lib/payroll/calc";
import { parsePayTerms } from "@/lib/payroll/form";
import { defaultWeek, payDayOf, weekOfInstant, weekStartOf } from "@/lib/payroll/week";
import { readAll } from "@/lib/supabase/paged";
import type { PayItemKind, SettlementStatus } from "@/types/database";
import { DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { ITEMS_BY_ROOM, TERMS_BY_ROOM, termsFields, VOID_NOTE, type SeedItem } from "../seed-data/payroll";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

/** Who builds, approves and pays in each room. */
const ACTOR_BY_ROOM = { demo: "owner@demo.tms.local", other: "owner@other.tms.local" } as const;
/** The driver whose oldest week has a void settlement before its live one, and the old percent it was built with. */
const VOID_DRIVER = "D-109";
const VOID_PERCENT = 65;

export type PlannedSettlement = { driver: string; week: string; status: Exclude<SettlementStatus, "void">; voidFirst: boolean };

/**
 * The state of each seeded driver-week, `groups` being every (driver
 * number, week) with delivered loads, today's week left out: weeks before
 * last week paid, except the newest of them approved; last week draft,
 * except its first driver approved; the oldest week of VOID_DRIVER has a
 * void settlement first. Ordered by week, then driver.
 */
export function planSettlements(groups: readonly { driver: string; week: string }[], today: string): PlannedSettlement[] {
  const current = weekStartOf(today);
  const last = defaultWeek(today);
  const sorted = [...groups].filter((g) => g.week < current).sort((a, b) => (a.week === b.week ? (a.driver < b.driver ? -1 : 1) : a.week < b.week ? -1 : 1));
  const older = sorted.filter((g) => g.week < last);
  const newestOlder = older.length > 0 ? older[older.length - 1] : null;
  const lastWeek = sorted.filter((g) => g.week === last);
  const oldestVoid = sorted.find((g) => g.driver === VOID_DRIVER) ?? null;
  return sorted.map((g) => ({
    ...g,
    status: g.week === last ? (g === lastWeek[0] ? "approved" : "draft") : g === newestOlder && older.length > 1 ? "approved" : "paid",
    voidFirst: g === oldestVoid,
  }));
}

/** A seeded item's settlement: the earliest planned one of its driver paid on or after its day. */
export function settlementForItem(item: { driver: string; item_on: string }, plan: readonly PlannedSettlement[]): PlannedSettlement | null {
  return plan.filter((p) => p.driver === item.driver && payDayOf(p.week) >= item.item_on).sort((a, b) => (a.week < b.week ? -1 : 1))[0] ?? null;
}

const clampNow = (iso: string) => new Date(Math.min(Date.parse(iso), Date.now())).toISOString();

type DbLoad = { id: string; load_number: string; driver_id: string; co_driver_id: string | null; delivered_at: string; loaded_mi: number | null; empty_mi: number | null; customer_ref: string | null };

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, room: RoomKey, organizationId: string, name: string, tz: string, actorId: string | null): Promise<void> {
  const today = todayIn(tz);
  const drivers = must(await admin.from("drivers").select("id, driver_number").eq("organization_id", organizationId).limit(1000), `drivers of ${name}`) as { id: string; driver_number: string }[];
  const driverId = new Map(drivers.map((d) => [d.driver_number, d.id]));
  const numberOf = new Map(drivers.map((d) => [d.id, d.driver_number]));

  // Terms: added for a driver without any; never overwritten.
  const haveTerms = new Set((must(await admin.from("driver_pay_terms").select("driver_id").eq("organization_id", organizationId).limit(1000), `terms of ${name}`) as { driver_id: string }[]).map((t) => t.driver_id));
  for (const t of TERMS_BY_ROOM[room]) {
    const id = driverId.get(t.driver);
    if (!id || haveTerms.has(id)) continue;
    const parsed = parsePayTerms(termsFields(t));
    if (!parsed.ok) throw new Error(`terms of ${t.driver}: ${JSON.stringify(parsed.fieldErrors)}`);
    must(await admin.from("driver_pay_terms").insert({ organization_id: organizationId, driver_id: id, ...parsed.value }).select("id"), `terms of ${t.driver}`);
    ctx.created(`pay terms of ${t.driver} in ${name}`);
  }
  const terms = new Map(
    (must(await admin.from("driver_pay_terms").select("*").eq("organization_id", organizationId).limit(1000), `terms of ${name}`) as (PayTermsInput & { driver_id: string })[]).map((t) => [t.driver_id, t]),
  );

  // Delivered loads with their charge sums and routes (twelve weeks of history: read page by page).
  const loads = await readAll<DbLoad>(
    (from, to) =>
      admin
        .from("loads")
        .select("id, load_number, driver_id, co_driver_id, delivered_at, loaded_mi, empty_mi, customer_ref")
        .eq("organization_id", organizationId)
        .eq("status", "delivered")
        .is("archived_at", null)
        .not("driver_id", "is", null)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: DbLoad[] | null; error: { message: string } | null }>,
  );
  const loadByRef = new Map(loads.map((l) => [`${l.driver_id}:${l.customer_ref}`, l]));

  // Amounts: added once (driver, kind, note).
  const haveItems = new Set(
    (must(await admin.from("driver_pay_items").select("driver_id, kind, note").eq("organization_id", organizationId).limit(1000), `amounts of ${name}`) as { driver_id: string; kind: string; note: string | null }[]).map((i) => `${i.driver_id}:${i.kind}:${i.note}`),
  );
  const toAttach: { id: string; driver: string; kind: PayItemKind; item_on: string; amount_cents: number; created_at: string; note: string }[] = [];
  for (const x of ITEMS_BY_ROOM[room] as readonly SeedItem[]) {
    const id = driverId.get(x.driver);
    if (!id || haveItems.has(`${id}:${x.kind}:${x.note}`)) continue;
    const item_on = addDays(today, -x.daysAgo);
    const load = x.loadRef ? (loadByRef.get(`${id}:${x.loadRef}`) ?? null) : null;
    const row = must(
      await admin
        .from("driver_pay_items")
        .insert({ organization_id: organizationId, driver_id: id, kind: x.kind, item_on, amount_cents: parseDollarsToCents(x.dollars), note: x.note, load_id: load?.id ?? null, created_by: actorId, created_at: `${item_on}T15:00:00Z` })
        .select("id, created_at")
        .single(),
      `amount ${x.note}`,
    ) as { id: string; created_at: string };
    ctx.created(`${x.kind} for ${x.driver} in ${name}`);
    if (x.attach) toAttach.push({ id: row.id, driver: x.driver, kind: x.kind, item_on, amount_cents: parseDollarsToCents(x.dollars)!, created_at: row.created_at, note: x.note });
  }

  // Charges and stops of those loads, a hundred loads a request (each answer well under the 1000-row cap, and a short URL).
  const loadIds = loads.map((l) => l.id);
  const charges: { load_id: string; kind: string; amount_cents: number }[] = [];
  const stops: { load_id: string; sequence: number; stop_type: string; places: { city: string; state: string } | null }[] = [];
  for (let i = 0; i < loadIds.length; i += 100) {
    const chunk = loadIds.slice(i, i + 100);
    charges.push(...(must(await admin.from("load_charges").select("load_id, kind, amount_cents").eq("organization_id", organizationId).in("load_id", chunk).order("id"), `charges of ${name}`) as typeof charges));
    stops.push(
      ...(must(
        await admin.from("load_stops").select("load_id, sequence, stop_type, places(city, state)").eq("organization_id", organizationId).in("load_id", chunk).order("sequence").order("id"),
        `stops of ${name}`,
      ) as unknown as typeof stops),
    );
  }
  const sum = (loadId: string, kind: string) => charges.filter((c) => c.load_id === loadId && c.kind === kind).reduce((a, c) => a + c.amount_cents, 0);
  const routeOf = (loadId: string) => {
    const mine = stops.filter((s) => s.load_id === loadId);
    const p = mine.find((s) => s.stop_type === "pickup")?.places;
    const d = [...mine].reverse().find((s) => s.stop_type === "delivery")?.places;
    return `${p ? `${p.city}, ${p.state}` : "—"} → ${d ? `${d.city}, ${d.state}` : "—"}`;
  };

  // Weeks with delivered loads, for drivers with terms; a week with any settlement of the driver is left alone.
  const existing = new Set(
    (must(await admin.from("driver_settlements").select("driver_id, week_start").eq("organization_id", organizationId).limit(5000), `settlements of ${name}`) as { driver_id: string; week_start: string }[]).map((s) => `${s.driver_id}:${s.week_start}`),
  );
  const groups = new Map<string, { driver: string; week: string }>();
  // A team load (dispatchers, 2026-11-30) goes on both drivers' settlements, each by their own terms.
  for (const l of loads) {
    for (const d of [l.driver_id, l.co_driver_id]) {
      if (d === null || !terms.has(d)) continue;
      const week = weekOfInstant(l.delivered_at, tz);
      if (existing.has(`${d}:${week}`)) continue;
      groups.set(`${d}:${week}`, { driver: numberOf.get(d)!, week });
    }
  }
  const plan = planSettlements([...groups.values()], today);
  if (plan.length === 0) return;

  // Escrow already held per driver (settlements not void).
  const balances = new Map<string, number>();
  const held = must(
    await admin.from("driver_settlement_lines").select("amount_cents, kind, driver_settlements!inner(driver_id, status)").eq("organization_id", organizationId).in("kind", ["escrow", "escrow_refund"]).limit(5000),
    `escrow of ${name}`,
  ) as unknown as { amount_cents: number; driver_settlements: { driver_id: string; status: string } }[];
  for (const h of held) if (h.driver_settlements.status !== "void") balances.set(h.driver_settlements.driver_id, (balances.get(h.driver_settlements.driver_id) ?? 0) - h.amount_cents);

  for (const p of plan) {
    const id = driverId.get(p.driver)!;
    const t = terms.get(id)!;
    const weekLoads: LoadInput[] = loads
      .filter((l) => (l.driver_id === id || l.co_driver_id === id) && weekOfInstant(l.delivered_at, tz) === p.week)
      .map((l) => ({ ...l, linehaul_cents: sum(l.id, "linehaul"), fuel_surcharge_cents: sum(l.id, "fuel_surcharge"), detention_cents: sum(l.id, "detention") }));
    const items: ItemInput[] = toAttach
      .filter((i) => i.driver === p.driver && settlementForItem(i, plan) === p)
      .map((i) => ({ id: i.id, kind: i.kind, item_on: i.item_on, amount_cents: i.amount_cents, created_at: i.created_at, attached: true }));
    const write = async (status: SettlementStatus, rule: PayTermsInput, withItems: ItemInput[]) => {
      const balance = balances.get(id) ?? 0;
      const built = buildSettlement({ terms: rule, loads: weekLoads, items: withItems, escrowBalance: balance, payOn: payDayOf(p.week) });
      const createdAt = clampNow(`${addDays(p.week, 7)}T15:00:00Z`);
      const later = (h: number) => clampNow(new Date(Date.parse(createdAt) + h * 3_600_000).toISOString());
      const paid = status === "paid";
      const row = must(
        await admin
          .from("driver_settlements")
          .insert({
            organization_id: organizationId,
            driver_id: id,
            week_start: p.week,
            week_end: addDays(p.week, 6),
            pay_on: payDayOf(p.week),
            status,
            pay_method: rule.pay_method,
            ...built.figures,
            ...built.totals,
            approved_at: status === "approved" || paid || status === "void" ? later(1) : null,
            approved_by: status === "draft" ? null : actorId,
            paid_on: paid ? payDayOf(p.week) : null,
            payment_method: paid ? "ach" : null,
            payment_reference: paid ? `ACH ${p.driver}-${p.week.replaceAll("-", "").slice(2)}` : null,
            paid_at: paid ? clampNow(`${payDayOf(p.week)}T18:00:00Z`) : null,
            paid_by: paid ? actorId : null,
            sent_at: paid ? clampNow(`${payDayOf(p.week)}T18:05:00Z`) : null,
            sent_by: paid ? actorId : null,
            voided_at: status === "void" ? later(2) : null,
            void_note: status === "void" ? VOID_NOTE : null,
            voided_by: status === "void" ? actorId : null,
            created_by: actorId,
            created_at: createdAt,
          })
          .select("id, settlement_number")
          .single(),
        `settlement of ${p.driver} for ${p.week}`,
      ) as { id: string; settlement_number: string };
      const lineRows = built.lines.map((l, i) => {
        const load = l.load_id ? loads.find((x) => x.id === l.load_id)! : null;
        return {
          organization_id: organizationId,
          settlement_id: row.id,
          sequence: i + 1,
          ...l,
          load_number: load?.load_number ?? null,
          route: load ? routeOf(load.id) : null,
          delivered_on: load ? dayOf(load.delivered_at, tz) : null,
          description: l.pay_item_id ? (toAttach.find((a) => a.id === l.pay_item_id)?.note ?? null) : null,
          is_live: status !== "void",
        };
      });
      if (lineRows.length) must(await admin.from("driver_settlement_lines").insert(lineRows).select("id"), `lines of ${row.settlement_number}`);
      if (status !== "void") {
        for (const i of withItems) must(await admin.from("driver_pay_items").update({ settlement_id: row.id }).eq("id", i.id).select("id"), `item on ${row.settlement_number}`);
        balances.set(id, balance - built.lines.filter((l) => l.kind === "escrow" || l.kind === "escrow_refund").reduce((a, l) => a + l.amount_cents, 0));
      }
      ctx.created(`settlement ${row.settlement_number} (${p.driver}, week of ${p.week}, ${status}) in ${name}`);
    };
    if (p.voidFirst) {
      const old: PayTermsInput = t.pay_method === "percent" ? { ...t, pay_percent: VOID_PERCENT } : { ...t, loaded_rate_mills: (t.loaded_rate_mills ?? 0) - 50 };
      await write("void", old, []);
    }
    await write(p.status, t, items);
  }
}

/** The day of an instant in the room's zone (the line's delivered_on). */
function dayOf(iso: string, tz: string): string {
  return todayIn(tz, new Date(iso));
}

/** Seeds both rooms' pay after the loads. */
export async function seedPayrollStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    const actor = foundation.users[ACTOR_BY_ROOM[room.key]]?.id ?? null;
    await seedRoom(ctx, ctx.svc, room.key, id, name, room.timezone, actor);
  }
}
