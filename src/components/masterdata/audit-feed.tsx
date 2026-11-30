import Link from "next/link";
import { defaultAuditFields, feedActor, feedLines, feedLink, refKeys, type FieldLabels, type RefKind, type RefNames } from "@/lib/audit/feed";
import { formatDateTime } from "@/lib/format/datetime";
import { createClient } from "@/lib/supabase/server";
import type { AuditFeedRow } from "@/types/database";
import { DetailSection } from "./detail-blocks";

export type { FieldLabels } from "@/lib/audit/feed";
export { changeLines } from "@/lib/audit/feed";

const LIMIT = 20;

type Supabase = Awaited<ReturnType<typeof createClient>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One kind's rows by id in the active room, under the reader's RLS (at most 100 ids). */
function readRefs(supabase: Supabase, organizationId: string, kind: RefKind, ids: string[]) {
  const some = ids.slice(0, 100);
  switch (kind) {
    case "driver":
      return supabase.from("drivers").select("id, first_name, last_name").eq("organization_id", organizationId).in("id", some);
    case "truck":
      return supabase.from("trucks").select("id, unit_number").eq("organization_id", organizationId).in("id", some);
    case "trailer":
      return supabase.from("trailers").select("id, unit_number").eq("organization_id", organizationId).in("id", some);
    case "customer":
      return supabase.from("customers").select("id, name").eq("organization_id", organizationId).in("id", some);
    case "fleet_option":
      return supabase.from("fleet_options").select("id, label").eq("organization_id", organizationId).in("id", some);
    case "place":
      return supabase.from("places").select("id, name").eq("organization_id", organizationId).in("id", some);
  }
}

/** "Ana Ruiz", "101", "Acme Feed", "Demo Carrier Yard": the shown name of a referenced row. */
function refName(row: Record<string, unknown>): string {
  if ("unit_number" in row) return String(row.unit_number ?? "");
  if ("name" in row) return String(row.name ?? "");
  if ("label" in row) return String(row.label ?? "");
  return `${String(row.first_name ?? "")} ${String(row.last_name ?? "")}`.trim();
}

/** Names of the drivers, units, customers, fleet list names (0032) and places (0041) the rows refer to; what the reader cannot read stays unnamed. */
async function refNames(supabase: Supabase, organizationId: string, keys: string[]): Promise<RefNames> {
  const names: RefNames = new Map();
  const byKind = new Map<RefKind, string[]>();
  for (const k of new Set(keys)) {
    const [kind, id] = k.split(":") as [RefKind, string];
    if (["driver", "truck", "trailer", "customer", "fleet_option", "place"].includes(kind) && UUID.test(id)) byKind.set(kind, [...(byKind.get(kind) ?? []), id]);
  }
  await Promise.all(
    [...byKind].map(async ([kind, ids]) => {
      const { data, error } = await readRefs(supabase, organizationId, kind, ids);
      if (error) {
        console.error("[masterdata] audit feed names failed:", error.message);
        return;
      }
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        const n = refName(row);
        if (n) names.set(`${kind}:${String(row.id)}`, n);
      }
    }),
  );
  return names;
}

/**
 * The record's "Changes" section: the last 20 audit rows, newest first, with
 * who and when (`tz`: the reader's display zone, their own or the room's), of the active room only. Rows come from
 * audit_entity_feed (room admins only, spec 5.6: for anyone else it returns
 * nothing and the section is omitted), which names the actor by the rule of
 * the load's status history: a current or former member by name, a platform
 * admin outside the room as "Platform support". Every line is built by the
 * total functions of src/lib/audit/feed.ts: a malformed row is a plain line.
 * `zoneLabels`: the record's card shows times in more than one zone, so each
 * time here carries its zone's short name ("Sat 11/14 18:54 EST").
 */
export async function AuditFeed({
  organizationId,
  entityType,
  entityId,
  tz,
  fields,
  zoneLabels = false,
}: {
  organizationId: string;
  entityType: string;
  entityId: string;
  tz: string;
  fields?: FieldLabels;
  zoneLabels?: boolean;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("audit_entity_feed", { p_org: organizationId, p_entity_type: entityType, p_entity_id: entityId, p_limit: LIMIT });
  if (error) {
    console.error("[masterdata] audit feed failed:", error.message);
    return null;
  }
  const rows = (data ?? []) as AuditFeedRow[];
  if (rows.length === 0) return null;

  const labels = fields ?? defaultAuditFields(entityType);
  const names = await refNames(supabase, organizationId, rows.flatMap((e) => refKeys(e.action, e.payload, labels)));

  return (
    <DetailSection title="Changes">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((e) => {
          // An import's or an undo's row links to Import history (every reader of this feed is a room admin, who may open it).
          const link = feedLink(e.payload);
          return (
            <li key={e.id} className="flex flex-col">
              {feedLines(e, labels, names).map((l, i) =>
                link && i === 0 ? (
                  <Link key={i} href={link} className="underline">
                    {l}
                  </Link>
                ) : (
                  <span key={i}>{l}</span>
                ),
              )}
              <span className="num text-secondary text-muted">
                {feedActor(e)} · {formatDateTime(e.created_at, tz, undefined, { zone: zoneLabels })}
              </span>
            </li>
          );
        })}
      </ol>
    </DetailSection>
  );
}
