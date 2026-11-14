import { formatDateTime } from "@/lib/format/datetime";
import { createClient } from "@/lib/supabase/server";
import { DetailSection } from "./detail-blocks";

/** Field labels and enum value labels of an entity, for "Changed status from Active to Needs repair". */
export type FieldLabels = Record<string, { label: string; options?: readonly { value: string; label: string }[] }>;

const LIMIT = 20;
const ACTIONS: Record<string, string> = { create: "Created", archive: "Archived", restore: "Restored" };

/** "needs_repair" → "Needs repair", for a field or value without a label. */
const humanize = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** A label inside a sentence: the first word lower-cased unless it is an acronym ("Status" → "status", "VIN" stays). */
function inSentence(label: string): string {
  const firstWord = label.split(" ")[0];
  return firstWord.length > 1 && firstWord === firstWord.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** Sentences of one update: enum fields with old and new value, other fields by name. */
export function changeLines(changes: Record<string, { from: unknown; to: unknown }>, fields: FieldLabels = {}): string[] {
  const lines: string[] = [];
  const plain: string[] = [];
  for (const [key, c] of Object.entries(changes)) {
    const f = fields[key];
    const label = f?.label ?? humanize(key);
    if (f?.options) {
      const name = (v: unknown) => f.options!.find((o) => o.value === v)?.label ?? (v === null ? "none" : String(v));
      lines.push(`Changed ${inSentence(label)} from ${name(c.from)} to ${name(c.to)}`);
    } else {
      plain.push(inSentence(label));
    }
  }
  if (plain.length) lines.push(`Changed ${plain.join(", ")}`);
  return lines.length ? lines : ["Changed"];
}

/**
 * The record's "Changes" section: the last 20 audit rows, newest first, with
 * who and when (room time zone), of the active room only. audit_log is readable by room admins only
 * (spec 5.6): for anyone else RLS returns nothing and the section is omitted.
 */
export async function AuditFeed({
  organizationId,
  entityType,
  entityId,
  tz,
  fields,
}: {
  organizationId: string;
  entityType: string;
  entityId: string;
  tz: string;
  fields?: FieldLabels;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_log")
    .select("id, action, actor_id, payload, created_at")
    .eq("organization_id", organizationId)
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(LIMIT);
  if (error) {
    console.error("[masterdata] audit feed failed:", error.message);
    return null;
  }
  if (!data || data.length === 0) return null;

  const actorIds = [...new Set(data.map((e) => e.actor_id).filter((x): x is string => typeof x === "string"))];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: people } = await supabase.from("profiles").select("id, full_name").in("id", actorIds);
    for (const p of people ?? []) names.set(p.id, p.full_name);
  }

  return (
    <DetailSection title="Changes">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {data.map((e) => {
          const changes = (e.payload as { changes?: Record<string, { from: unknown; to: unknown }> } | null)?.changes;
          const lines = e.action === "update" && changes ? changeLines(changes, fields) : [ACTIONS[e.action] ?? humanize(e.action)];
          const who = (e.actor_id && names.get(e.actor_id)) || "Unknown user";
          return (
            <li key={e.id} className="flex flex-col">
              {lines.map((l) => (
                <span key={l}>{l}</span>
              ))}
              <span className="num text-secondary text-muted">
                {who} · {formatDateTime(e.created_at, tz)}
              </span>
            </li>
          );
        })}
      </ol>
    </DetailSection>
  );
}
