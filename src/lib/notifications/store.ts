// Writing notices (spec B "At once" and "Sweep"). The logic here is plain:
// who gets a notice, what is inserted, revived, resolved or archived, and which
// rows are pushed. The database and push live behind NotificationRepo
// (repo.ts for the real one, a fake in the tests).
import type { NotificationKind, NotificationModule } from "./kinds";
import type { Notice } from "./rules";

export type RoomMember = { id: string; user_id: string; is_owner: boolean; module_access: Record<string, string | undefined> | null };
export type RoomAccess = { members: RoomMember[]; enabledModules: readonly string[] };
export type UserSettings = { muted: readonly string[]; pushEnabled: boolean };

/** What the store reads back of a stored row. */
export type StoredRow = {
  id: string;
  user_id: string;
  dedupe_key: string;
  module: NotificationModule;
  audience: "dispatcher" | "module";
  title: string;
  body: string;
  href: string;
  due_at: string;
  load_id: string | null;
  resolved_at: string | null;
  archived_at: string | null;
};

export type RowInput = {
  user_id: string;
  kind: NotificationKind;
  module: NotificationModule;
  audience: "dispatcher" | "module";
  entity_type: Notice["entityType"];
  entity_id: string;
  load_id: string | null;
  title: string;
  body: string;
  href: string;
  dedupe_key: string;
  due_at: string;
};

export type RowPatch = Partial<Pick<RowInput, "module" | "audience" | "load_id" | "title" | "body" | "href" | "due_at">> & {
  resolved_at?: null;
  archived_at?: null;
  read_at?: null;
};

export type ClaimedRow = { id: string; user_id: string; title: string; body: string };

export interface NotificationRepo {
  access(org: string): Promise<RoomAccess>;
  settings(userIds: readonly string[]): Promise<Map<string, UserSettings>>;
  /** Rows of these keys in the room, in any state. */
  rowsByKey(org: string, keys: readonly string[]): Promise<StoredRow[]>;
  /** Rows neither resolved nor archived. */
  openRows(org: string): Promise<StoredRow[]>;
  /** Inserts; a row whose (user, key) exists already is skipped. `pushedAt` set means it never pushes. */
  insert(org: string, rows: readonly RowInput[], pushedAt: string | null): Promise<number>;
  update(org: string, id: string, patch: RowPatch): Promise<void>;
  markGone(org: string, ids: readonly string[], field: "resolved_at" | "archived_at", at: string): Promise<void>;
  /** Sets `pushed_at` on the room's open unpushed rows and returns them: one caller wins each row. */
  claimUnpushed(org: string, at: string): Promise<ClaimedRow[]>;
  /** Sends one push to every live device of the user; true when at least one took it. */
  deliver(userId: string, payload: { title: string; body: string; url: string }): Promise<boolean>;
  claimSweep(org: string): Promise<{ claimed: boolean; firstRun: boolean }>;
  sweepDone(org: string): Promise<void>;
}

const canView = (m: RoomMember, module: string) =>
  m.is_owner || m.module_access?.admin === "edit" || m.module_access?.[module] === "view" || m.module_access?.[module] === "edit";
const dispatchesAll = (m: RoomMember) => m.is_owner || m.module_access?.admin === "edit" || m.module_access?.dispatch === "edit";

/** The users a notice is for: the same test as notification_visible in 0049, so a row is never written for someone the bell would hide. */
export function recipientsFor(n: Notice, access: RoomAccess): string[] {
  if (!access.enabledModules.includes(n.module)) return [];
  return access.members
    .filter((m) => canView(m, n.module))
    .filter((m) => n.audience === "module" || (n.dispatcherMemberId !== null ? m.id === n.dispatcherMemberId : dispatchesAll(m)))
    .map((m) => m.user_id);
}

const pairKey = (userId: string, key: string) => `${userId}\u0000${key}`;

/** Expands notices to rows: one per (user, key), first notice wins, muted kinds dropped. */
export function planRows(notices: readonly Notice[], access: RoomAccess, settings: ReadonlyMap<string, UserSettings>): RowInput[] {
  const out = new Map<string, RowInput>();
  for (const n of notices) {
    for (const user of recipientsFor(n, access)) {
      if (settings.get(user)?.muted.includes(n.kind)) continue;
      const k = pairKey(user, n.dedupeKey);
      if (out.has(k)) continue;
      out.set(k, {
        user_id: user,
        kind: n.kind,
        module: n.module,
        audience: n.audience,
        entity_type: n.entityType,
        entity_id: n.entityId,
        load_id: n.loadId,
        title: n.title,
        body: n.body,
        href: n.href,
        dedupe_key: n.dedupeKey,
        due_at: n.dueAt,
      });
    }
  }
  return [...out.values()];
}

/** What changes on a row found again: new text, and a resolved or archived row comes back unread (never pushed again). */
export function patchFor(existing: StoredRow, want: RowInput): RowPatch | null {
  const patch: RowPatch = {};
  if (existing.title !== want.title) patch.title = want.title;
  if (existing.body !== want.body) patch.body = want.body;
  if (existing.href !== want.href) patch.href = want.href;
  if (Date.parse(existing.due_at) !== Date.parse(want.due_at)) patch.due_at = want.due_at;
  if (existing.load_id !== want.load_id) patch.load_id = want.load_id;
  // Who may see a row follows its module and audience (notification_visible): keep them current on an open row too.
  if (existing.module !== want.module) patch.module = want.module;
  if (existing.audience !== want.audience) patch.audience = want.audience;
  if (existing.resolved_at !== null || existing.archived_at !== null) {
    Object.assign(patch, { resolved_at: null, archived_at: null, read_at: null });
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

export type StoreResult = { created: number; pushed: number; rows: RowInput[] };

/**
 * Writes the notices for a room: inserts new rows, updates or revives known
 * ones, then pushes every unpushed row unless `quiet` (a room's first sweep),
 * in which case new rows are written as already pushed.
 */
export async function storeNotices(repo: NotificationRepo, org: string, notices: readonly Notice[], o: { quiet: boolean; now: Date }): Promise<StoreResult> {
  const access = await repo.access(org);
  const users = [...new Set(notices.flatMap((n) => recipientsFor(n, access)))];
  const settings = users.length > 0 ? await repo.settings(users) : new Map<string, UserSettings>();
  const rows = planRows(notices, access, settings);
  const at = o.now.toISOString();

  const known = rows.length > 0 ? await repo.rowsByKey(org, [...new Set(rows.map((r) => r.dedupe_key))]) : [];
  const byPair = new Map(known.map((r) => [pairKey(r.user_id, r.dedupe_key), r]));
  const fresh: RowInput[] = [];
  for (const r of rows) {
    const ex = byPair.get(pairKey(r.user_id, r.dedupe_key));
    if (ex === undefined) fresh.push(r);
    else {
      const patch = patchFor(ex, r);
      if (patch !== null) await repo.update(org, ex.id, patch);
    }
  }
  const created = fresh.length > 0 ? await repo.insert(org, fresh, o.quiet ? at : null) : 0;

  let pushed = 0;
  if (!o.quiet) {
    const claimed = await repo.claimUnpushed(org, at);
    const pushOn = claimed.length > 0 ? await repo.settings([...new Set(claimed.map((c) => c.user_id))]) : new Map<string, UserSettings>();
    for (const c of claimed) {
      if (pushOn.get(c.user_id)?.pushEnabled !== true) continue;
      if (await repo.deliver(c.user_id, { title: c.title, body: c.body, url: `/notifications/${c.id}` })) pushed++;
    }
  }
  return { created, pushed, rows };
}

/**
 * After a sweep wrote what is true now: an open row whose key is no longer
 * produced is resolved (it leaves the bell); one whose key is still produced
 * but no longer for that user (left the room, lost the right, the load moved
 * to another dispatcher, the kind was muted) is archived.
 */
export function planCleanup(open: readonly StoredRow[], wanted: readonly RowInput[]): { resolve: string[]; archive: string[] } {
  const pairs = new Set(wanted.map((r) => pairKey(r.user_id, r.dedupe_key)));
  const keys = new Set(wanted.map((r) => r.dedupe_key));
  const resolve: string[] = [];
  const archive: string[] = [];
  for (const r of open) {
    if (pairs.has(pairKey(r.user_id, r.dedupe_key))) continue;
    (keys.has(r.dedupe_key) ? archive : resolve).push(r.id);
  }
  return { resolve, archive };
}
