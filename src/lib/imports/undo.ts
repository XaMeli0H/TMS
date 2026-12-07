// Undo of an applied import (Phase 12): what to do with each record the run
// wrote. Pure. A created record is archived; a filled or updated one gets the
// changed fields back from its snapshot. A record changed after the import
// (its updated_at is no longer the one the import left) is not touched and is
// named, and so is one archived since (a filled record) or already archived
// (a created one). A created record that is in use now (a driver holds the
// unit, a truck has the trailer hooked, a load or a stop names it: what the
// Archive button would refuse or silently release) is not archived either and
// is named "in use now" (FL-11).

/** The days an import can be undone (the design: 30). */
export const UNDO_DAYS = 30;
/** The days the uploaded file is kept (the design: 90). */
export const FILE_DAYS = 90;

export interface UndoSnapshot {
  id: string;
  record_id: string | null;
  action: "created" | "filled" | "updated";
  before: Record<string, unknown> | null;
  changed_fields: string[];
  state: "pending" | "written" | "failed";
  after_updated_at: string | null;
  undo_state: string | null;
}

export interface CurrentRecord {
  id: string;
  updated_at: string;
  archived_at: string | null;
}

export type UndoStep =
  | { snapshot: string; recordId: string; kind: "archive" }
  | { snapshot: string; recordId: string; kind: "restore"; values: Record<string, unknown>; expectedUpdatedAt: string }
  | { snapshot: string; recordId: string; kind: "changed_since" }
  | { snapshot: string; recordId: string; kind: "in_use" }
  | { snapshot: string; recordId: string; kind: "nothing" };

/**
 * Two timestamps are the same instant to the microsecond ("…:05.12+00:00"
 * and "…:05.120000Z"). Date.parse keeps milliseconds only, so the fraction is
 * compared as text.
 */
export function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const norm = (s: string) => {
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(s.trim());
    if (!m) return null;
    const off = m[4] === "Z" ? "+00:00" : m[4].length === 3 ? `${m[4]}:00` : m[4].includes(":") ? m[4] : `${m[4].slice(0, 3)}:${m[4].slice(3)}`;
    const ms = Date.parse(`${m[1]}T${m[2]}${off}`);
    return Number.isNaN(ms) ? null : `${ms}.${(m[3] ?? "").padEnd(6, "0")}`;
  };
  const x = norm(a);
  return x !== null && x === norm(b);
}

/**
 * Minutes after which a run still "applying" counts as finished with
 * failures (migration 0031): an apply is a server action of at most five
 * minutes (the import pages' maxDuration), so a run older than this was left
 * by a server that stopped mid-apply. Undo may then take it and remove what
 * it wrote.
 */
export const APPLY_STALL_MINUTES = 10;

/** Whether a run claimed for apply at `startedAt` is past APPLY_STALL_MINUTES at `now`. */
export function applyStalled(startedAt: string | null | undefined, now: Date): boolean {
  if (!startedAt) return false;
  const t = Date.parse(startedAt);
  return Number.isFinite(t) && now.getTime() - t >= APPLY_STALL_MINUTES * 60_000;
}

export type RunUndo = "open" | "applying" | "closed" | "undone" | "none";

/**
 * What History offers for a run at `now`: undo while it is applied (or
 * stalled while applying) within UNDO_DAYS of its apply, "applying" while an
 * apply is still writing, "closed" after UNDO_DAYS, "undone" once undone.
 */
export function runUndo(run: { status: string; applied_at: string | null; apply_started_at?: string | null }, now: Date): RunUndo {
  if (run.status === "undone") return "undone";
  if (run.status === "applying") {
    if (!applyStalled(run.apply_started_at, now)) return "applying";
    return undoOpen(run.apply_started_at ?? null, now) ? "open" : "closed";
  }
  if (run.status !== "applied") return "none";
  return undoOpen(run.applied_at, now) ? "open" : "closed";
}

/** Whether a run applied at `appliedAt` can still be undone at `now`. */
export function undoOpen(appliedAt: string | null, now: Date): boolean {
  if (!appliedAt) return false;
  const t = Date.parse(appliedAt);
  return Number.isFinite(t) && now.getTime() - t <= UNDO_DAYS * 86_400_000;
}

/**
 * The step for each written snapshot not undone yet; `current` holds the
 * records as they are now (missing: gone); `inUse` the created records that
 * something uses now.
 */
export function planUndo(snapshots: readonly UndoSnapshot[], current: ReadonlyMap<string, CurrentRecord>, inUse: ReadonlySet<string> = new Set()): UndoStep[] {
  const steps: UndoStep[] = [];
  for (const s of snapshots) {
    if (s.state !== "written" || s.record_id === null || s.undo_state !== null) continue;
    const now = current.get(s.record_id);
    const base = { snapshot: s.id, recordId: s.record_id };
    if (!now || !sameInstant(now.updated_at, s.after_updated_at)) {
      steps.push({ ...base, kind: "changed_since" });
      continue;
    }
    if (s.action === "created") {
      steps.push(now.archived_at !== null ? { ...base, kind: "nothing" } : inUse.has(s.record_id) ? { ...base, kind: "in_use" } : { ...base, kind: "archive" });
      continue;
    }
    if (now.archived_at !== null || !s.before) {
      steps.push({ ...base, kind: "changed_since" });
      continue;
    }
    const values = Object.fromEntries(s.changed_fields.map((f) => [f, Object.hasOwn(s.before!, f) ? s.before![f] : null]));
    steps.push({ ...base, kind: "restore", values, expectedUpdatedAt: now.updated_at });
  }
  return steps;
}
