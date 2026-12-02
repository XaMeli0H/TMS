// The audit payload of a load's edit (saveLoad in src/lib/actions/loads.ts).
// Pure, so its shape can be checked against record_audit_event's rule
// (src/lib/audit/shape.ts): column-style keys with {from, to} pairs.
import { diffValues } from "@/lib/masterdata/diff";

export type ChangeStop = { id: string | null; stop_type: string; place_id: string; appointment_start: string; appointment_end: string | null; fcfs?: boolean; reference: string | null; notes: string | null };
export type ChangeCharge = { id: string | null; kind: string; amount_cents: number; description: string | null };
type Side = { load: Record<string, unknown>; stops: readonly ChangeStop[]; charges: readonly ChangeCharge[] };

/**
 * `{ changes }`: the changed load fields (from/to), the stops (count from/to)
 * when any stop changed, the charges (total cents from/to) when the money
 * changed. The same charges in another order is a reorder, not a change of
 * money: `charges_reordered: true` beside `changes`. Null when the save
 * changed nothing (A1, addition 2): such a save writes no audit row.
 */
export function loadUpdatePayload(fields: readonly string[], before: Side, after: Side): { changes: Record<string, { from: unknown; to: unknown }>; charges_reordered?: true } | null {
  const changes = diffValues(Object.fromEntries(fields.map((k) => [k, before.load[k] ?? null])), Object.fromEntries(fields.map((k) => [k, after.load[k] ?? null])));
  const stopKey = (x: ChangeStop) => [x.id, x.stop_type, x.place_id, Date.parse(x.appointment_start), x.appointment_end === null ? null : Date.parse(x.appointment_end), x.fcfs ?? false, x.reference, x.notes];
  if (JSON.stringify(before.stops.map(stopKey)) !== JSON.stringify(after.stops.map(stopKey))) changes.stops = { from: before.stops.length, to: after.stops.length };
  const chargeKey = (x: ChangeCharge) => JSON.stringify([x.id, x.kind, x.amount_cents, x.description]);
  const beforeKeys = before.charges.map(chargeKey);
  const afterKeys = after.charges.map(chargeKey);
  if (JSON.stringify(beforeKeys) === JSON.stringify(afterKeys)) return Object.keys(changes).length > 0 ? { changes } : null;
  if (JSON.stringify([...beforeKeys].sort()) === JSON.stringify([...afterKeys].sort())) return { changes, charges_reordered: true };
  changes.charges = { from: before.charges.reduce((a, c) => a + c.amount_cents, 0), to: after.charges.reduce((a, c) => a + c.amount_cents, 0) };
  return { changes };
}
