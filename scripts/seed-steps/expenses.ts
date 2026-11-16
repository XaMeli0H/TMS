// Seed step 9: truck expenses (Phase 11), from scripts/seed-data/expenses.ts.
//
// Each expense goes through the form's own parsing (parseExpense with the
// room's today) and is written with the service key. Expenses only: the
// trucks and drivers they name come from the master-data step.
//
// Idempotent and never overwriting: a room that has any expense already is
// left alone (its expenses were seeded, or someone entered their own).
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/accounting/dates";
import { parseExpense } from "@/lib/expenses/form";
import { todayIn } from "@/lib/format/datetime";
import { DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { EXPENSES_BY_ROOM, expenseFields } from "../seed-data/expenses";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, room: RoomKey, organizationId: string, name: string, tz: string): Promise<void> {
  const any = must(await admin.from("unit_expenses").select("id").eq("organization_id", organizationId).limit(1), `expenses of ${name}`) as { id: string }[];
  if (any.length > 0) return;
  const today = todayIn(tz);
  const trucks = must(await admin.from("trucks").select("id, unit_number").eq("organization_id", organizationId).limit(1000), `trucks of ${name}`) as { id: string; unit_number: string }[];
  const drivers = must(await admin.from("drivers").select("id, driver_number").eq("organization_id", organizationId).limit(1000), `drivers of ${name}`) as { id: string; driver_number: string }[];
  const truckId = new Map(trucks.map((t) => [t.unit_number, t.id]));
  const driverId = new Map(drivers.map((d) => [d.driver_number, d.id]));
  const rows = EXPENSES_BY_ROOM[room].map((e) => {
    const truck = truckId.get(e.truck);
    if (!truck) throw new Error(`expense seed: no truck ${e.truck} in ${name}`);
    const driver = e.driver === null ? null : (driverId.get(e.driver) ?? null);
    if (e.driver !== null && driver === null) throw new Error(`expense seed: no driver ${e.driver} in ${name}`);
    const parsed = parseExpense(expenseFields(e, addDays(today, -e.daysAgo), truck, driver), today);
    if (!parsed.ok) throw new Error(`expense seed: ${e.truck} ${e.kind} ${e.daysAgo} days ago: ${JSON.stringify(parsed.fieldErrors)}`);
    return { organization_id: organizationId, ...parsed.value.fields, load_id: null, source: "manual" };
  });
  for (let i = 0; i < rows.length; i += 200) {
    must(await admin.from("unit_expenses").insert(rows.slice(i, i + 200)).select("id"), `expenses of ${name}`);
  }
  ctx.created(`${rows.length} truck expenses in ${name}`);
}

/** Seeds both rooms' truck expenses after the master data. */
export async function seedExpensesStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    await seedRoom(ctx, ctx.svc, room.key, id, name, room.timezone);
  }
}
