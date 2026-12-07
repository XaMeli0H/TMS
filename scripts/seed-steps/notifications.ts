// Seed step: a few notices for the demo dispatcher (migration 0049), so the
// bell has something in it on a fresh database. They are the same notices the
// sweep would write: "Rate confirmation missing" for the dispatcher's open
// loads that have no rate confirmation, with the rule's own dedupe key, so the
// first sweep keeps them instead of resolving them. Already marked pushed: the
// seed never sends a push.
//
// Written with the service key, idempotent: a (user, key) that exists is skipped.
import { DEMO_ROOMS } from "../seed-data/foundation";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

const DISPATCHER = "dispatch@demo.tms.local";
const OPEN = ["booked", "assigned", "en_route_to_shipper", "at_shipper", "loaded", "en_route_to_receiver", "at_receiver"];
const MAX = 3;

export async function seedNotificationsStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id: org, name } = foundation.rooms[room.key];
  const who = foundation.users[DISPATCHER];
  if (!who?.memberId) return;

  const loads = must(
    await ctx.svc
      .from("loads")
      .select("id, load_number, created_at")
      .eq("organization_id", org)
      .eq("dispatcher_member_id", who.memberId)
      .in("status", OPEN)
      .is("archived_at", null)
      .order("created_at")
      .order("id")
      .limit(50),
    "open loads of the demo dispatcher",
  ) as { id: string; load_number: string; created_at: string }[];
  if (loads.length === 0) return;

  const withRateCon = new Set(
    (
      must(
        await ctx.svc
          .from("load_documents")
          .select("load_id")
          .eq("organization_id", org)
          .eq("kind", "rate_confirmation")
          .is("archived_at", null)
          .neq("review_status", "rejected")
          .in("load_id", loads.map((l) => l.id)),
        "rate confirmations of those loads",
      ) as { load_id: string }[]
    ).map((d) => d.load_id),
  );

  const rows = loads
    .filter((l) => !withRateCon.has(l.id))
    .slice(0, MAX)
    .map((l) => ({
      organization_id: org,
      user_id: who.id,
      kind: "rate_con_missing",
      module: "loads",
      audience: "dispatcher",
      entity_type: "load",
      entity_id: l.id,
      load_id: l.id,
      title: "Rate confirmation missing",
      body: `Load ${l.load_number}`,
      href: `/loads?id=${l.id}`,
      dedupe_key: `ratecon:${l.id}`,
      due_at: l.created_at,
      pushed_at: new Date().toISOString(),
    }));
  if (rows.length === 0) return;

  const made = must(
    await ctx.svc.from("notifications").upsert(rows, { onConflict: "organization_id,user_id,dedupe_key", ignoreDuplicates: true }).select("id"),
    "demo notices",
  ) as { id: string }[];
  if (made.length > 0) ctx.created(`${made.length} notices in ${name}`);
}
