// The sweep for one room (spec B "Sweep"): what is true now is written, what is
// no longer true leaves the bell. A room's first sweep writes quietly so
// switching notifications on does not push a backlog.
import { evaluateRoom, type RoomSnapshot } from "./rules";
import { planCleanup, storeNotices, type NotificationRepo } from "./store";

export type SweepDeps = {
  repo: NotificationRepo;
  snapshot: (org: string, now: Date) => Promise<RoomSnapshot>;
};

export type SweepResult = { skipped: boolean; created: number; pushed: number; resolved: number; archived: number };

export async function sweepRoom(org: string, now: Date, deps: SweepDeps): Promise<SweepResult> {
  const { repo } = deps;
  const claim = await repo.claimSweep(org);
  if (!claim.claimed) return { skipped: true, created: 0, pushed: 0, resolved: 0, archived: 0 };
  const notices = evaluateRoom(await deps.snapshot(org, now), now);
  const stored = await storeNotices(repo, org, notices, { quiet: claim.firstRun, now });
  const { resolve, archive } = planCleanup(await repo.openRows(org), stored.rows);
  const at = now.toISOString();
  if (resolve.length > 0) await repo.markGone(org, resolve, "resolved_at", at);
  if (archive.length > 0) await repo.markGone(org, archive, "archived_at", at);
  await repo.sweepDone(org);
  return { skipped: false, created: stored.created, pushed: stored.pushed, resolved: resolve.length, archived: archive.length };
}
