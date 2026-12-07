// Notices an action causes go out at once (decision 434) instead of waiting for
// the next sweep. Best effort: a failure here never fails the action, and only
// a code is logged, never row data.
import type { NotificationKind } from "./kinds";
import { evaluateRoom, type RoomSnapshot } from "./rules";
import { storeNotices, type NotificationRepo } from "./store";

export type NotifyScope = { type: "load"; id: string };

export type NotifyDeps = {
  repo: NotificationRepo;
  snapshot: (org: string, scope: NotifyScope, now: Date) => Promise<RoomSnapshot>;
  now: () => Date;
};

export async function notifyNow(org: string, kinds: readonly NotificationKind[], scope: NotifyScope, deps: NotifyDeps): Promise<void> {
  const now = deps.now();
  let snapshot: RoomSnapshot;
  try {
    snapshot = await deps.snapshot(org, scope, now);
  } catch {
    console.error("[notifications] notify failed:", "snapshot_failed");
    return;
  }
  try {
    const notices = evaluateRoom(snapshot, now).filter((n) => kinds.includes(n.kind) && n.loadId === scope.id);
    if (notices.length > 0) await storeNotices(deps.repo, org, notices, { quiet: false, now });
  } catch {
    console.error("[notifications] notify failed:", "store_failed");
  }
}
