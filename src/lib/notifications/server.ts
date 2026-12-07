// The notifications entry points with the real database and push: the sweep
// of every room (the cron route) and notifyNow for actions. Server only. The
// service client is used because neither has the recipients' sessions; the
// callers have already run their own guard (the cron secret, the action's).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NotificationKind } from "./kinds";
import { notifyNow, type NotifyScope } from "./notify-now";
import { sendPush, type PushPayload, type PushSub } from "./push";
import { createNotificationRepo } from "./repo";
import { readRoomSnapshot } from "./snapshot";
import { sweepRoom, type SweepResult } from "./sweep";
import { isPushEndpoint } from "./subscription";

type Admin = ReturnType<typeof createAdminClient>;

/** A device failing this many times in a row is archived. */
export const MAX_PUSH_FAILURES = 5;

/** Sends to every live device of the user and keeps the device list honest. True when one took it. */
export async function deliverToUser(admin: Admin, userId: string, payload: PushPayload): Promise<boolean> {
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, failed_count")
    .eq("user_id", userId)
    .is("archived_at", null)
    .order("id")
    .limit(20);
  if (error) throw new Error(error.message);
  // Checked again before sending: a row stored before the host check, or written some other way, is never posted to.
  const subs = ((data ?? []) as (PushSub & { failed_count: number })[]).filter((s) => isPushEndpoint(s.endpoint));
  const r = await sendPush(subs, payload);
  const at = new Date().toISOString();
  if (r.sent.length > 0) await admin.from("push_subscriptions").update({ last_ok_at: at, failed_count: 0 }).in("id", r.sent);
  if (r.gone.length > 0) await admin.from("push_subscriptions").update({ archived_at: at }).in("id", r.gone).is("archived_at", null);
  for (const id of r.failed) {
    const n = (subs.find((s) => s.id === id)?.failed_count ?? 0) + 1;
    await admin.from("push_subscriptions").update(n >= MAX_PUSH_FAILURES ? { failed_count: n, archived_at: at } : { failed_count: n }).eq("id", id);
  }
  return r.sent.length > 0;
}

const repoFor = (admin: Admin) => createNotificationRepo(admin, (userId, payload) => deliverToUser(admin, userId, payload));

export type RoomSweepResult = { organizationId: string; ok: boolean; code?: string } & Partial<Omit<SweepResult, "skipped">> & { skipped?: boolean };

/** Every live room, one at a time; one room's failure never stops the others. Ids, counts and codes only. */
export async function sweepAllRooms(now: () => Date = () => new Date()): Promise<RoomSweepResult[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("organizations").select("id").is("archived_at", null).order("id").limit(1000);
  if (error) throw new Error(error.message);
  const repo = repoFor(admin);
  const out: RoomSweepResult[] = [];
  for (const { id } of (data ?? []) as { id: string }[]) {
    try {
      const r = await sweepRoom(id, now(), { repo, snapshot: (org, at) => readRoomSnapshot(admin, org, at, { etas: true }) });
      out.push({ organizationId: id, ok: true, ...r });
    } catch {
      out.push({ organizationId: id, ok: false, code: "sweep_failed" });
    }
  }
  return out;
}

/** After an action's own write and audit: the notices it causes, at once. Never throws. */
export async function notifyAfterAction(org: string, kinds: readonly NotificationKind[], scope: NotifyScope): Promise<void> {
  let admin: Admin;
  try {
    admin = createAdminClient();
  } catch {
    console.error("[notifications] notify failed:", "not_configured");
    return;
  }
  await notifyNow(org, kinds, scope, {
    repo: repoFor(admin),
    snapshot: (o, s, at) => readRoomSnapshot(admin, o, at, { loadId: s.id }),
    now: () => new Date(),
  });
}

/** "Send a test" in Profile › Notifications: one push to every live device of the caller. False when none took it. */
export async function sendTestToUser(userId: string): Promise<boolean> {
  return deliverToUser(createAdminClient(), userId, { title: "Test notice", body: "Push works on this device", url: "/notifications" });
}
