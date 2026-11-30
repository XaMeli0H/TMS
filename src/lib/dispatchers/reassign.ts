// Pure helpers of the reassign actions: reading the functions' jsonb and the
// one-line result the dialog shows.
import type { ReassignCounts, ReassignedRow, ReassignResult } from "./types";

function rows(v: unknown): ReassignedRow[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is { id: string; from?: unknown } => !!r && typeof (r as { id?: unknown }).id === "string")
    .map((r) => ({ id: r.id, from: typeof r.from === "string" ? r.from : null }));
}

/** reassign_drivers_dispatcher / reassign_loads_dispatcher → rows to audit and counts. */
export function parseReassignResult(data: unknown): ReassignResult {
  const o = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const drivers = rows(o.drivers);
  const loads = rows(o.loads);
  const kept = typeof o.loads_kept === "number" && Number.isFinite(o.loads_kept) ? o.loads_kept : 0;
  return { drivers, loads, counts: { drivers_moved: drivers.length, loads_moved: loads.length, loads_kept: kept } };
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Moved 3 drivers and 7 loads. 2 loads kept their dispatcher." or "Nothing to move". */
export function reassignResultText(r: ReassignCounts): string {
  const moved = [r.drivers_moved > 0 ? n(r.drivers_moved, "driver", "drivers") : null, r.loads_moved > 0 ? n(r.loads_moved, "load", "loads") : null].filter(Boolean);
  const head = moved.length > 0 ? `Moved ${moved.join(" and ")}.` : "Nothing to move";
  if (r.loads_kept <= 0) return head;
  const kept = r.loads_kept === 1 ? "1 load kept its dispatcher." : `${r.loads_kept} loads kept their dispatcher.`;
  return `${moved.length > 0 ? head : "Nothing to move."} ${kept}`;
}

/** The audit payload of one reassigned row: `{ changes: { <field>: { from, to } } }` (the shape record_audit_event checks). */
export function reassignChange(field: "fleet_manager_member_id" | "dispatcher_member_id", from: string | null, to: string | null) {
  return { changes: { [field]: { from, to } } };
}
