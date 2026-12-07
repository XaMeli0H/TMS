// The real NotificationRepo: the notifications tables of 0049 through the
// service client (the sweep has no session). Every read and write of room data
// is filtered by the room; per-user settings are the user's own, not a room's.
import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import type { ClaimedRow, NotificationRepo, RoomAccess, StoredRow, UserSettings } from "./store";

type Admin = ReturnType<typeof createAdminClient>;
export type Deliver = (userId: string, payload: { title: string; body: string; url: string }) => Promise<boolean>;

const CHUNK = 200;
const STORED = "id, user_id, dedupe_key, module, audience, title, body, href, due_at, load_id, resolved_at, archived_at";

function chunks<T>(xs: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
}

function check(r: { error: { message: string } | null }): void {
  if (r.error) throw new Error(r.error.message);
}

/** The room's sweep claim (55 s, one runner at a time) and whether the room was never swept. */
export async function claimSweep(admin: Admin, org: string): Promise<{ claimed: boolean; firstRun: boolean }> {
  const r = await admin.rpc("claim_notification_sweep", { p_org: org });
  check(r);
  const row = (Array.isArray(r.data) ? r.data[0] : r.data) as { claimed: boolean; first_run: boolean } | undefined;
  return { claimed: row?.claimed === true, firstRun: row?.first_run === true };
}

export async function sweepDone(admin: Admin, org: string): Promise<void> {
  check(await admin.rpc("notification_run_done", { p_org: org }));
}

export function createNotificationRepo(admin: Admin, deliver: Deliver): NotificationRepo {
  return {
    async access(org): Promise<RoomAccess> {
      const room = await admin.from("organizations").select("enabled_modules, archived_at").eq("id", org).maybeSingle<{ enabled_modules: string[]; archived_at: string | null }>();
      check(room);
      if (!room.data || room.data.archived_at !== null) return { members: [], enabledModules: [] };
      const members = await readAll<RoomAccess["members"][number]>((from, to) =>
        admin.from("organization_members").select("id, user_id, is_owner, module_access").eq("organization_id", org).eq("is_active", true).order("id").range(from, to),
      );
      return { members, enabledModules: room.data.enabled_modules ?? [] };
    },

    async settings(userIds) {
      const out = new Map<string, UserSettings>(userIds.map((id) => [id, { muted: [], pushEnabled: false }]));
      for (const part of chunks(userIds)) {
        const r = await admin.from("notification_settings").select("user_id, muted_kinds, push_enabled").in("user_id", part);
        check(r);
        for (const s of (r.data ?? []) as { user_id: string; muted_kinds: string[] | null; push_enabled: boolean }[]) {
          out.set(s.user_id, { muted: s.muted_kinds ?? [], pushEnabled: s.push_enabled === true });
        }
      }
      return out;
    },

    async rowsByKey(org, keys) {
      const out: StoredRow[] = [];
      for (const part of chunks(keys)) {
        out.push(...(await readAll<StoredRow>((from, to) => admin.from("notifications").select(STORED).eq("organization_id", org).in("dedupe_key", part).order("id").range(from, to))));
      }
      return out;
    },

    openRows(org) {
      return readAll<StoredRow>((from, to) =>
        admin.from("notifications").select(STORED).eq("organization_id", org).is("resolved_at", null).is("archived_at", null).order("id").range(from, to),
      );
    },

    async insert(org, rows, pushedAt) {
      let n = 0;
      for (const part of chunks(rows)) {
        const r = await admin
          .from("notifications")
          .upsert(
            part.map((row) => ({ ...row, organization_id: org, pushed_at: pushedAt })),
            { onConflict: "organization_id,user_id,dedupe_key", ignoreDuplicates: true },
          )
          .select("id");
        check(r);
        n += r.data?.length ?? 0;
      }
      return n;
    },

    async update(org, id, patch) {
      check(await admin.from("notifications").update(patch).eq("organization_id", org).eq("id", id));
    },

    async markGone(org, ids, field, at) {
      for (const part of chunks(ids)) {
        check(await admin.from("notifications").update({ [field]: at }).eq("organization_id", org).in("id", part).is(field, null));
      }
    },

    async claimUnpushed(org, at): Promise<ClaimedRow[]> {
      // One UPDATE … WHERE pushed_at IS NULL RETURNING: two callers never both get a row.
      const r = await admin
        .from("notifications")
        .update({ pushed_at: at })
        .eq("organization_id", org)
        .is("pushed_at", null)
        .is("resolved_at", null)
        .is("archived_at", null)
        .select("id, user_id, title, body");
      check(r);
      return (r.data ?? []) as ClaimedRow[];
    },

    deliver,

    claimSweep: (org) => claimSweep(admin, org),
    sweepDone: (org) => sweepDone(admin, org),
  };
}
