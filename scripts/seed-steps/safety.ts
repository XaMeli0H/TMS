// Seed step 7: Safety (Phase 7). The Safety papers and accidents of both demo
// rooms, exactly as scripts/seed-data/safety.ts lists them, dated from the
// room's today (todayIn of its zone).
//
// Written with the service key, as the other steps write theirs; every read
// and write names the room. Idempotent, and it never overwrites: a paper is
// found by its owner, kind and (for other) title, live or archived; an
// accident by its description. A missing one is created; an owner that is
// gone (archived since) is skipped with a note.
import { todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { addDays } from "@/lib/safety/expirations";
import { DEMO_ROOMS, type RoomKey } from "../seed-data/foundation";
import { SAFETY_ACCIDENTS, SAFETY_PAPERS } from "../seed-data/safety";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

type Ids = Record<string, string>;

const OWNER_COLUMN = { driver: "driver_id", truck: "truck_id", trailer: "trailer_id" } as const;

/** Live drivers by number, trucks and trailers by unit number, of one room. */
async function crewIds(ctx: SeedContext, organizationId: string): Promise<{ driver: Ids; truck: Ids; trailer: Ids }> {
  const read = async (table: "drivers" | "trucks" | "trailers", key: "driver_number" | "unit_number") => {
    const rows = must(await ctx.svc.from(table).select(`id, ${key}`).eq("organization_id", organizationId).is("archived_at", null).order("id").limit(1000), `${table} of the room`) as unknown as Record<string, string>[];
    return Object.fromEntries(rows.map((r) => [r[key], r.id]));
  };
  return { driver: await read("drivers", "driver_number"), truck: await read("trucks", "unit_number"), trailer: await read("trailers", "unit_number") };
}

/** The instant `daysAgo` days before today at `hour`:00 in `tz`. */
function at(today: string, daysAgo: number, hour: number, tz: string): string {
  const local = `${addDays(today, -daysAgo)}T${String(hour).padStart(2, "0")}:00`;
  const iso = zonedTimeToUtc(local, tz);
  if (!iso) throw new Error(`no such time ${local} in ${tz}`);
  return iso;
}

async function seedRoom(ctx: SeedContext, key: RoomKey, organizationId: string, tz: string): Promise<void> {
  const today = todayIn(tz);
  const ids = await crewIds(ctx, organizationId);
  for (const p of SAFETY_PAPERS[key]) {
    const ownerId = ids[p.owner][p.number];
    const what = `${p.kind}${p.title ? ` (${p.title})` : ""} of ${p.owner} ${p.number} in ${key}`;
    if (!ownerId) {
      console.log(`  note: skipped the paper ${what}: the ${p.owner} is not live`);
      continue;
    }
    let q = ctx.svc.from("compliance_items").select("id").eq("organization_id", organizationId).eq("owner_type", p.owner).eq(OWNER_COLUMN[p.owner], ownerId).eq("kind", p.kind);
    q = p.title ? q.eq("title", p.title) : q;
    const found = must(await q.limit(1), `find ${what}`) as { id: string }[];
    if (found.length > 0) continue;
    must(
      await ctx.svc
        .from("compliance_items")
        .insert({ organization_id: organizationId, owner_type: p.owner, [OWNER_COLUMN[p.owner]]: ownerId, kind: p.kind, title: p.title ?? null, expires_on: addDays(today, p.expiresIn), note: p.note ?? null })
        .select("id")
        .single(),
      `create ${what}`,
    );
    ctx.created(`Safety paper ${what}`);
  }
  for (const a of SAFETY_ACCIDENTS[key]) {
    const found = must(await ctx.svc.from("accidents").select("id").eq("organization_id", organizationId).eq("description", a.description).limit(1), "find accident") as { id: string }[];
    if (found.length > 0) continue;
    const ref = (type: "driver" | "truck" | "trailer", n: string | null) => (n === null ? null : (ids[type][n] ?? null));
    must(
      await ctx.svc
        .from("accidents")
        .insert({
          organization_id: organizationId,
          occurred_at: at(today, a.daysAgo, a.hour, tz),
          driver_id: ref("driver", a.driver),
          truck_id: ref("truck", a.truck),
          trailer_id: ref("trailer", a.trailer),
          city: a.city,
          state: a.state,
          description: a.description,
          severity: a.severity,
          dot_recordable: a.dotRecordable,
          injuries: a.injuries,
          fatalities: 0,
          tow_away: a.towAway,
          citation_issued: a.citation,
          preventable: a.preventable,
          damage_estimate_cents: a.damageCents,
          notes: a.notes ?? null,
          status: a.status,
          status_changed_at: at(today, a.statusDaysAgo, 15, tz),
          ...(a.closed ? { closed_at: at(today, a.closed.daysAgo, 15, tz), closing_note: a.closed.note } : {}),
        })
        .select("id")
        .single(),
      `create accident in ${key}`,
    );
    ctx.created(`accident in ${key} on ${addDays(today, -a.daysAgo)}`);
  }
}

/** Seeds (or completes) the Safety data of both demo rooms. */
export async function seedSafetyStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  for (const room of DEMO_ROOMS) await seedRoom(ctx, room.key, foundation.rooms[room.key].id, room.timezone);
}
