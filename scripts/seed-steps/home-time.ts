// Seed step: the Planner's home time (0051, colleague point 6), demo room only
// (scripts/seed-data/planner.ts, plannerHomeTime).
//
// Written with the service key. A driver who already has a period that is not archived
// is left as they are (reruns, and a period someone changed through the board).
import { DEMO_ROOMS } from "../seed-data/foundation";
import { plannerHomeTime } from "../seed-data/planner";
import { todayIn } from "../../src/lib/format/datetime";
import { addDays } from "../../src/lib/reports/period";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

export async function seedHomeTimeStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id: org, name } = foundation.rooms[room.key];
  const today = todayIn(room.timezone);
  const periods = plannerHomeTime(today);
  const drivers = must(
    await ctx.svc.from("drivers").select("id, driver_number").eq("organization_id", org).in("driver_number", periods.map((p) => p.driver)).order("driver_number"),
    `home time drivers of ${name}`,
  ) as { id: string; driver_number: string }[];
  const idOf = new Map(drivers.map((d) => [d.driver_number, d.id]));
  const held = must(
    await ctx.svc.from("driver_home_time").select("driver_id").eq("organization_id", org).is("archived_at", null).order("driver_id"),
    `home time of ${name}`,
  ) as { driver_id: string }[];
  const has = new Set(held.map((h) => h.driver_id));
  const rows = periods
    .filter((p) => idOf.has(p.driver) && !has.has(idOf.get(p.driver)!))
    .map((p) => ({ organization_id: org, driver_id: idOf.get(p.driver)!, starts_on: addDays(today, p.startDay), ends_on: addDays(today, p.endDay), note: p.note }));
  if (rows.length === 0) return;
  const added = must(await ctx.svc.from("driver_home_time").insert(rows).select("id"), `home time of ${name}`) as { id: string }[];
  ctx.created(`${added.length} home time period${added.length === 1 ? "" : "s"} in ${name}`);
}
