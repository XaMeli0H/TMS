import { describe, expect, it, vi } from "vitest";
import { notifyNow } from "./notify-now";
import type { Notice, RoomSnapshot, SnapLoad } from "./rules";
import { patchFor, planCleanup, recipientsFor, storeNotices, type NotificationRepo, type RoomAccess, type RowInput, type RowPatch, type StoredRow, type UserSettings } from "./store";
import { sweepRoom } from "./sweep";

const ORG = "org-1";
const NOW = new Date("2026-12-04T15:00:00Z");
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);

type Row = StoredRow & RowInput & { read_at: string | null; pushed_at: string | null };

/** The table and push in memory, with the same rules as the real repo. */
function fakeRepo(access: RoomAccess, settings: Record<string, Partial<UserSettings>> = {}) {
  const rows: Row[] = [];
  const pushes: { user: string; url: string }[] = [];
  let runs = 0;
  let seq = 0;
  const repo: NotificationRepo = {
    access: async () => access,
    settings: async (ids) => new Map(ids.map((id) => [id, { muted: settings[id]?.muted ?? [], pushEnabled: settings[id]?.pushEnabled ?? true }])),
    rowsByKey: async (_org, keys) => rows.filter((r) => keys.includes(r.dedupe_key)),
    openRows: async () => rows.filter((r) => r.resolved_at === null && r.archived_at === null),
    insert: async (_org, input, pushedAt) => {
      let n = 0;
      for (const r of input) {
        if (rows.some((x) => x.user_id === r.user_id && x.dedupe_key === r.dedupe_key)) continue;
        rows.push({ ...r, id: `n${++seq}`, read_at: null, pushed_at: pushedAt, resolved_at: null, archived_at: null });
        n++;
      }
      return n;
    },
    update: async (_org, id, patch: RowPatch) => {
      Object.assign(rows.find((r) => r.id === id)!, patch);
    },
    markGone: async (_org, ids, field, at) => {
      for (const r of rows) if (ids.includes(r.id)) r[field] = at;
    },
    claimUnpushed: async (_org, at) => {
      const got = rows.filter((r) => r.pushed_at === null && r.resolved_at === null && r.archived_at === null);
      for (const r of got) r.pushed_at = at;
      return got.map((r) => ({ id: r.id, user_id: r.user_id, title: r.title, body: r.body }));
    },
    deliver: async (user, p) => {
      pushes.push({ user, url: p.url });
      return true;
    },
    claimSweep: async () => ({ claimed: true, firstRun: runs === 0 }),
    sweepDone: async () => {
      runs++;
    },
  };
  return { repo, rows, pushes, markRun: () => runs++ };
}

const member = (id: string, user: string, access: Record<string, string>, owner = false) => ({ id, user_id: user, is_owner: owner, module_access: access });
const ACCESS: RoomAccess = {
  enabledModules: ["loads", "dispatch", "accounting", "safety"],
  members: [
    member("m1", "u1", { loads: "edit", dispatch: "edit" }),
    member("m2", "u2", { loads: "edit", dispatch: "edit" }),
    member("m3", "u3", { accounting: "edit", loads: "view" }),
    member("m4", "u4", { loads: "view" }),
  ],
};

const notice = (o: Partial<Notice> = {}): Notice => ({
  kind: "papers_complete",
  module: "accounting",
  audience: "module",
  dispatcherMemberId: null,
  entityType: "load",
  entityId: "L1",
  loadId: "L1",
  title: "All papers in",
  body: "Load 1042 is ready to bill",
  href: "/loads?id=L1",
  dedupeKey: "papers:L1",
  dueAt: NOW.toISOString(),
  ...o,
});

const load = (o: Partial<SnapLoad> = {}): SnapLoad => ({
  id: "L1",
  number: "1042",
  status: "delivered",
  billing_status: "ready_to_bill",
  dispatcher_member_id: "m1",
  driver_id: "d1",
  truck_id: "t1",
  booked_at: later(-48 * 60).toISOString(),
  delivered_at: later(-60).toISOString(),
  stops: [],
  documents: ["rate_confirmation", "bol", "pod"].map((kind) => ({ kind, review_status: "accepted" as const, archived_at: null })),
  position: null,
  etas: {},
  ...o,
});
const snap = (loads: SnapLoad[]): RoomSnapshot => ({ tz: "America/Chicago", loads, charges: [], drivers: [], expiring: [] });

describe("recipientsFor", () => {
  it("module notices go to members with the module at view or edit, and owners", () => {
    expect(recipientsFor(notice(), { ...ACCESS, members: [...ACCESS.members, member("m9", "u9", {}, true)] })).toEqual(["u3", "u9"]);
  });
  it("dispatcher notices go to the load's dispatcher, else every dispatch editor", () => {
    const n = notice({ kind: "late_risk", module: "loads", audience: "dispatcher", dispatcherMemberId: "m2" });
    expect(recipientsFor(n, ACCESS)).toEqual(["u2"]);
    expect(recipientsFor({ ...n, dispatcherMemberId: null }, ACCESS)).toEqual(["u1", "u2"]);
  });
  it("nobody when the module is off in the room", () => {
    expect(recipientsFor(notice(), { ...ACCESS, enabledModules: ["loads"] })).toEqual([]);
  });
});

describe("storeNotices", () => {
  it("one push: notifyNow then the sweep give one row and one push", async () => {
    const f = fakeRepo(ACCESS);
    f.markRun(); // not the room's first sweep
    await notifyNow(ORG, ["papers_complete"], { type: "load", id: "L1" }, { repo: f.repo, snapshot: async () => snap([load()]), now: () => NOW });
    await sweepRoom(ORG, later(1), { repo: f.repo, snapshot: async () => snap([load()]) });
    expect(f.rows.map((r) => [r.user_id, r.dedupe_key])).toEqual([["u3", "papers:L1"]]);
    expect(f.pushes).toEqual([{ user: "u3", url: "/notifications/n1" }]);
  });

  it("quiet start: the first sweep writes rows and pushes nothing; the next new one pushes", async () => {
    const f = fakeRepo(ACCESS);
    const r = await sweepRoom(ORG, NOW, { repo: f.repo, snapshot: async () => snap([load()]) });
    expect(r).toMatchObject({ created: 1, pushed: 0 });
    expect(f.rows[0].pushed_at).toBe(NOW.toISOString());
    expect(f.pushes).toEqual([]);
    await sweepRoom(ORG, later(1), { repo: f.repo, snapshot: async () => snap([load(), load({ id: "L2", number: "1043" })]) });
    expect(f.pushes).toEqual([{ user: "u3", url: "/notifications/n2" }]);
  });

  it("reassigned: the old dispatcher's row is archived and the new one gets it", async () => {
    const f = fakeRepo(ACCESS);
    f.markRun();
    const open = (dispatcher: string) => load({ status: "assigned", billing_status: "not_ready", delivered_at: null, booked_at: later(-120).toISOString(), documents: [], dispatcher_member_id: dispatcher });
    await sweepRoom(ORG, NOW, { repo: f.repo, snapshot: async () => snap([open("m1")]) });
    await sweepRoom(ORG, later(1), { repo: f.repo, snapshot: async () => snap([open("m2")]) });
    expect(f.rows.map((r) => [r.user_id, r.dedupe_key, r.archived_at === null])).toEqual([
      ["u1", "ratecon:L1", false],
      ["u2", "ratecon:L1", true],
    ]);
  });

  it("a condition that is gone resolves the row; when it comes back it is unread again and not pushed again", async () => {
    const f = fakeRepo(ACCESS);
    f.markRun();
    await sweepRoom(ORG, NOW, { repo: f.repo, snapshot: async () => snap([load()]) });
    f.rows[0].read_at = NOW.toISOString();
    await sweepRoom(ORG, later(1), { repo: f.repo, snapshot: async () => snap([load({ billing_status: "missing_paperwork" })]) });
    expect(f.rows[0].resolved_at).not.toBeNull();
    await sweepRoom(ORG, later(2), { repo: f.repo, snapshot: async () => snap([load()]) });
    expect(f.rows[0]).toMatchObject({ resolved_at: null, read_at: null });
    expect(f.pushes).toHaveLength(1);
  });

  it("a muted kind gives no row", async () => {
    const f = fakeRepo(ACCESS, { u3: { muted: ["papers_complete"] } });
    const r = await storeNotices(f.repo, ORG, [notice()], { quiet: false, now: NOW });
    expect(r.created).toBe(0);
    expect(f.rows).toEqual([]);
  });

  it("push off for the user: the row is written and marked, nothing is sent", async () => {
    const f = fakeRepo(ACCESS, { u3: { pushEnabled: false } });
    await storeNotices(f.repo, ORG, [notice()], { quiet: false, now: NOW });
    expect(f.rows[0].pushed_at).toBe(NOW.toISOString());
    expect(f.pushes).toEqual([]);
  });
});

describe("patchFor", () => {
  it("an open row whose key now comes under another module or audience is moved, so the bell does not hide it", () => {
    const existing: StoredRow = { id: "a", user_id: "u1", dedupe_key: "charge:c1", module: "loads", audience: "dispatcher", title: "T", body: "B", href: "/", due_at: NOW.toISOString(), load_id: "L1", resolved_at: null, archived_at: null };
    const want = { ...existing, kind: "pending_charge_added", module: "accounting", audience: "module", entity_type: "load", entity_id: "L1" } as RowInput;
    expect(patchFor(existing, want)).toEqual({ module: "accounting", audience: "module" });
    expect(patchFor(existing, { ...want, module: "loads", audience: "dispatcher" })).toBeNull();
  });
});

describe("planCleanup", () => {
  it("resolves keys no longer produced and archives keys that moved to other users", () => {
    const row = (id: string, user_id: string, dedupe_key: string): StoredRow => ({ id, user_id, dedupe_key, module: "loads", audience: "dispatcher", title: "", body: "", href: "/", due_at: NOW.toISOString(), load_id: null, resolved_at: null, archived_at: null });
    const want = [{ user_id: "u2", dedupe_key: "late:s1" }] as RowInput[];
    expect(planCleanup([row("a", "u1", "late:s1"), row("b", "u2", "late:s1"), row("c", "u1", "pod:L1")], want)).toEqual({ resolve: ["c"], archive: ["a"] });
  });
});

describe("notifyNow", () => {
  it("writes only the kinds asked for, for that load", async () => {
    const f = fakeRepo(ACCESS);
    const s = snap([load(), load({ id: "L2", number: "1043" })]);
    s.charges = [{ id: "c1", load_id: "L1", created_at: NOW.toISOString() }];
    await notifyNow(ORG, ["pending_charge_added"], { type: "load", id: "L1" }, { repo: f.repo, snapshot: async () => s, now: () => NOW });
    expect([...new Set(f.rows.map((r) => r.dedupe_key))]).toEqual(["charge:c1"]);
  });

  it("never throws, and logs a code only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      notifyNow(ORG, ["papers_complete"], { type: "load", id: "L1" }, { repo: fakeRepo(ACCESS).repo, snapshot: async () => { throw new Error("secret detail"); }, now: () => NOW }),
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("[notifications] notify failed:", "snapshot_failed");
    log.mockRestore();
  });
});
