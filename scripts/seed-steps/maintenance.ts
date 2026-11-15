// Seed step 7: repair orders (Phase 8), from scripts/seed-data/maintenance.ts.
//
// Written with the service key, in their final state, as the loads step
// writes its loads: the app's path (repair_order_advance and the others)
// dates every step now, and these were reported, scheduled and completed days
// ago. The insert trigger issues the number and logs one row of history; the
// step then writes the history the repair order would have had (reported,
// scheduled, a step back where the data has one, in service, completed or
// cancelled), dated on the data's days, by the room's dispatcher (Demo
// Carrier) or owner (Other Carrier).
//
// Idempotent and never overwriting: a unit that already has a repair order
// with the same problem is left alone, whatever its state now.
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/accounting/dates";
import { todayIn } from "@/lib/format/datetime";
import type { RepairStatus } from "@/types/database";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { REPAIRS_BY_ROOM, type SeedRepair } from "../seed-data/maintenance";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

/** Who records the demo history in each room. */
const ACTOR_BY_ROOM = { demo: "dispatch@demo.tms.local", other: "owner@other.tms.local" } as const;

/** An instant on day `day` (YYYY-MM-DD) at hh:00 UTC (morning in the US zones). */
const at = (day: string, hour: number) => `${day}T${String(hour).padStart(2, "0")}:00:00Z`;

type Event = { from_status: RepairStatus | null; to_status: RepairStatus; note: string | null; occurred_at: string };

/** The history a seeded repair order would have had, oldest first. */
export function seedHistory(x: SeedRepair, today: string): Event[] {
  const reported = addDays(today, -x.reportedDaysAgo);
  const out: Event[] = [{ from_status: null, to_status: "reported", note: null, occurred_at: at(reported, 14) }];
  const order: RepairStatus[] = ["reported", "scheduled", "in_service", "completed"];
  const reach = x.status === "cancelled" ? 0 : order.indexOf(x.status);
  const push = (to: RepairStatus, note: string | null, when: string) => out.push({ from_status: out[out.length - 1].to_status, to_status: to, note, occurred_at: when });
  if (reach >= 1) {
    push("scheduled", null, at(reported, 15));
    if (x.backNote) {
      push("reported", x.backNote, at(reported, 16));
      push("scheduled", null, at(reported, 17));
    }
  }
  if (reach >= 2) push("in_service", null, at(addDays(today, -(x.scheduledDaysAgo ?? x.reportedDaysAgo)), 18));
  if (reach >= 3) push("completed", null, at(addDays(today, -(x.completedDaysAgo ?? 0)), 20));
  if (x.status === "cancelled") push("cancelled", x.cancelNote ?? null, at(addDays(reported, 1), 15));
  return out;
}

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, organizationId: string, name: string, tz: string, repairs: readonly SeedRepair[], actorId: string | null): Promise<number> {
  const today = todayIn(tz);
  const units = new Map<string, string>();
  for (const [table, type] of [["trucks", "truck"], ["trailers", "trailer"]] as const) {
    const rows = must(await admin.from(table).select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).limit(1000), `${table} of ${name}`) as { id: string; unit_number: string }[];
    for (const u of rows) units.set(`${type}:${u.unit_number}`, u.id);
  }
  const existing = must(
    await admin.from("repair_orders").select("unit_type, truck_id, trailer_id, problem").eq("organization_id", organizationId).order("id").limit(1000),
    `repair orders of ${name}`,
  ) as { unit_type: string; truck_id: string | null; trailer_id: string | null; problem: string }[];
  const have = new Set(existing.map((e) => `${e.unit_type}:${e.truck_id ?? e.trailer_id}:${e.problem}`));

  let created = 0;
  for (const x of repairs) {
    const unitId = units.get(`${x.unit.type}:${x.unit.number}`);
    if (!unitId) {
      console.log(`  skipped the repair order "${x.problem}": ${x.unit.type} ${x.unit.number} is not in ${name} or is archived`);
      continue;
    }
    if (have.has(`${x.unit.type}:${unitId}:${x.problem}`)) continue;
    const history = seedHistory(x, today);
    const last = history[history.length - 1];
    const row = must(
      await admin
        .from("repair_orders")
        .insert({
          organization_id: organizationId,
          unit_type: x.unit.type,
          truck_id: x.unit.type === "truck" ? unitId : null,
          trailer_id: x.unit.type === "trailer" ? unitId : null,
          problem: x.problem,
          kind: x.kind,
          urgency: x.urgency,
          reported_by: x.reportedBy,
          reported_on: addDays(today, -x.reportedDaysAgo),
          vendor: x.vendor,
          scheduled_on: x.scheduledDaysAgo === null ? null : addDays(today, -x.scheduledDaysAgo),
          odometer_mi: x.unit.type === "truck" ? x.odometerMi : null,
          parts_cents: x.partsCents,
          labor_cents: x.laborCents,
          vendor_invoice_number: x.vendorInvoice,
          notes: x.notes,
          status: x.status,
          completed_on: x.completedDaysAgo === null ? null : addDays(today, -x.completedDaysAgo),
          cancelled_at: x.status === "cancelled" ? last.occurred_at : null,
          created_by: actorId,
          created_at: history[0].occurred_at,
        })
        .select("id, ro_number")
        .single(),
      `repair order "${x.problem}" in ${name}`,
    ) as { id: string; ro_number: string };
    // The trigger logged the insert as one step; the history is the data's.
    must(await admin.from("repair_order_events").delete().eq("organization_id", organizationId).eq("repair_order_id", row.id), `history of ${row.ro_number}`);
    must(
      await admin.from("repair_order_events").insert(history.map((e) => ({ organization_id: organizationId, repair_order_id: row.id, ...e, actor_id: actorId, created_at: e.occurred_at }))),
      `history of ${row.ro_number}`,
    );
    created += 1;
    ctx.created(`repair order ${row.ro_number} (${x.unit.type} ${x.unit.number}) in ${name}`);
  }
  return created;
}

/** Seeds both rooms' repair orders after the master data. */
export async function seedMaintenanceStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    const actor = foundation.users[ACTOR_BY_ROOM[room.key]]?.id ?? null;
    const created = await seedRoom(ctx, ctx.svc, id, name, room.timezone, REPAIRS_BY_ROOM[room.key], actor);
    console.log(`  ${name} repair orders: created ${created}`);
  }
}
