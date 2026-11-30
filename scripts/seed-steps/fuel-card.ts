// Seed step 10: fuel card lines (migration 0043), from scripts/seed-data/fuel-card.ts.
//
// The fictional report goes through the upload's own parser and truck
// matching (src/lib/expenses/fuel-card.ts); each matched line becomes a truck
// expense (source fleetone) and every line is stored in fuel_card_lines,
// written with the service key as import_fuel_card_lines would write them.
// The unmatched line stays open for the import page. Demo room only.
//
// Idempotent and never overwriting: a room that has any fuel card line
// already is left alone.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchTrucks, parseFleetOneReport, type FuelCardLine } from "@/lib/expenses/fuel-card";
import { todayIn } from "@/lib/format/datetime";
import { parseCsv } from "@/lib/imports/csv";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { FUEL_CARD_SEED_FILE, fuelCardSeedReport } from "../seed-data/fuel-card";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

/** The expense's note, as fuel_card_line_expense writes it. */
function note(l: FuelCardLine): string {
  const place = [l.city, l.state].filter(Boolean).join(", ");
  const fee = l.fee_cents > 0 ? `fee $${(l.fee_cents / 100).toFixed(2)}` : null;
  return ["Fleet One", place || null, fee, l.driver_name].filter(Boolean).join(" · ").slice(0, 500);
}

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, organizationId: string, name: string, tz: string): Promise<void> {
  const any = must(await admin.from("fuel_card_lines").select("id").eq("organization_id", organizationId).limit(1), `fuel card lines of ${name}`) as { id: string }[];
  if (any.length > 0) return;
  const today = todayIn(tz);
  const parsed = parseFleetOneReport(parseCsv(fuelCardSeedReport(today), ","), today);
  if (!parsed.ok) throw new Error(`fuel card seed: ${parsed.error}`);
  if (parsed.skipped.length > 0) throw new Error(`fuel card seed: skipped ${JSON.stringify(parsed.skipped)}`);
  const trucks = must(
    await admin.from("trucks").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).order("id").limit(1000),
    `trucks of ${name}`,
  ) as { id: string; unit_number: string }[];
  const importId = randomUUID();
  let matched = 0;
  for (const l of matchTrucks(parsed.lines, trucks)) {
    const { truck_id, ...line } = l;
    let expenseId: string | null = null;
    if (truck_id !== null) {
      const made = must(
        await admin
          .from("unit_expenses")
          .insert({
            organization_id: organizationId,
            kind: l.kind,
            occurred_on: l.occurred_on,
            truck_id,
            amount_cents: l.amount_cents,
            gallons: l.gallons,
            state: l.state,
            vendor: l.vendor,
            odometer_mi: l.odometer_mi,
            notes: note(l),
            source: "fleetone",
            external_ref: l.external_ref,
          })
          .select("id"),
        `fuel expense ${l.external_ref} of ${name}`,
      ) as { id: string }[];
      expenseId = made[0].id;
      matched++;
    }
    must(
      await admin.from("fuel_card_lines").insert({ organization_id: organizationId, ...line, import_id: importId, file_name: FUEL_CARD_SEED_FILE, expense_id: expenseId }).select("id"),
      `fuel card line ${l.external_ref} of ${name}`,
    );
  }
  ctx.created(`${parsed.lines.length} fuel card lines in ${name} (${matched} expenses, ${parsed.lines.length - matched} open)`);
}

/** Seeds the demo room's fuel card lines after the master data and the expenses. */
export async function seedFuelCardStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo");
  if (!room) throw new Error("fuel card seed: no demo room");
  const { id, name } = foundation.rooms.demo;
  await seedRoom(ctx, ctx.svc, id, name, room.timezone);
}
