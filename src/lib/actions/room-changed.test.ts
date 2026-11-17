// Final review A-I1: a form opened in room A and submitted after another tab
// switched the session to room B is refused with room_changed and writes
// nothing — a create, an invite, a company change, an archive, a release, a
// member change and a new link. (The telematics token paste is in
// telematics.test.ts, with its own in-memory client.) The session is mocked
// in room B; every form or bound argument names room A, names nothing, or
// names B (the control: the action proceeds).
import { ActionError } from "./action-error";

const ROOM_A = "11111111-1111-4111-8111-111111111111";
const ROOM_B = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

/** Every database call, by kind and target. */
const db: string[] = [];
const audit = vi.fn();
const inviteToRoom = vi.fn();
const issueLinkForMember = vi.fn();
const insertRecord = vi.fn(async () => ({ ok: true, id: ID }));
const setArchived = vi.fn(async () => ({ ok: true }));
const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { href });
});

function builder(table: string) {
  db.push(`from:${table}`);
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "update", "insert", "maybeSingle", "single", "order", "limit"]) b[m] = () => b;
  b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null, count: 1 }).then(ok);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => redirect(href) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({
    userId: "u1",
    profile: { full_name: "Ann Admin" },
    isPlatformAdmin: false,
    member: { id: "m1", is_owner: true, is_active: true, module_access: {} },
    organization: { id: ROOM_B, name: "Room B", timezone: "America/Chicago", enabled_modules: ["loads"], updated_at: "2026-11-14T12:00:00+00:00" },
    timezone: "America/Chicago",
  }),
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
// One live room: email not set up does not refuse the room admin here (0029, linksNeedEmail).
vi.mock("@/lib/platform/room-invitations", async (importOriginal) => ({ ...(await importOriginal<object>()), liveRoomCount: async () => 1 }));
vi.mock("@/lib/platform/invites", () => ({ inviteToRoom: (...a: unknown[]) => inviteToRoom(...a), issueLinkForMember: (...a: unknown[]) => issueLinkForMember(...a) }));
vi.mock("@/lib/masterdata/mutate", () => ({
  insertRecord: (...a: unknown[]) => insertRecord(...(a as [])),
  updateRecord: vi.fn(),
  setArchived: (...a: unknown[]) => setArchived(...(a as [])),
  archiveError: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    db.push("client");
    return { from: (t: string) => builder(t), rpc: async (n: string) => (db.push(`rpc:${n}`), { data: null, error: null }) };
  },
}));

import { releaseEquipment } from "./equipment";
import { updateOrganization } from "./organization";
import { inviteMember, regenerateInviteLink, setMemberActive } from "./team";
import { saveTruck, setTruckArchived } from "./trucks";

/** A form that records every key read from it. */
function trackedForm(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  const read: string[] = [];
  const tracked = new Proxy(fd, {
    get(target, prop) {
      const v = Reflect.get(target, prop);
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        if (prop === "get" || prop === "getAll" || prop === "has") read.push(String(a[0]));
        else read.push(`<${String(prop)}>`);
        return (v as (...x: unknown[]) => unknown).apply(target, a);
      };
    },
  });
  return { fd: tracked, read };
}

const TRUCK = { unit_number: "1041", status: "active", ownership: "owned" };
const INVITE = { email: "new.person@example.test", full_name: "New Person", title: "Dispatcher", module_access: '{"loads":"edit"}' };

beforeEach(() => {
  db.length = 0;
  for (const f of [audit, inviteToRoom, issueLinkForMember, insertRecord, setArchived, redirect]) f.mockClear();
});

describe("a form opened in another room", () => {
  for (const [label, room] of [
    ["room A", { room_id: ROOM_A }],
    ["no room at all", {}],
  ] as const) {
    it(`a new truck from ${label} is refused before the form is read, and nothing is written`, async () => {
      const { fd, read } = trackedForm({ ...TRUCK, ...room });
      expect(await saveTruck({}, fd)).toEqual({ error: "room_changed" });
      expect(read).toEqual(["room_id"]);
      expect(insertRecord).not.toHaveBeenCalled();
      expect(db).toEqual([]);
      expect(audit).not.toHaveBeenCalled();
    });

    it(`an invite from ${label} is refused: nobody is invited, no link, no audit`, async () => {
      const { fd, read } = trackedForm({ ...INVITE, ...room });
      const res = await inviteMember(undefined, fd);
      expect(res).toEqual({ error: "You switched company in another tab. Reload this page." });
      expect(res.inviteLink).toBeUndefined();
      expect(read).toEqual(["room_id"]);
      expect(inviteToRoom).not.toHaveBeenCalled();
      expect(db).toEqual([]);
      expect(audit).not.toHaveBeenCalled();
    });

    it(`a company change from ${label} is refused and writes nothing`, async () => {
      const { fd, read } = trackedForm({ name: "Renamed", timezone: "America/Denver", updated_at: "2026-11-14T12:00:00+00:00", ...room });
      expect(await updateOrganization(undefined, fd)).toEqual({ error: "You switched company in another tab. Reload this page." });
      expect(read).toEqual(["room_id"]);
      expect(db).toEqual([]);
    });
  }

  it("the control: a form from the session's room goes on to the write", async () => {
    const { fd } = trackedForm({ ...TRUCK, room_id: ROOM_B });
    await expect(saveTruck({}, fd)).rejects.toMatchObject({ href: expect.stringContaining(ID) });
    expect(insertRecord).toHaveBeenCalledTimes(1);
    expect(insertRecord.mock.calls[0]).toEqual([expect.objectContaining({ organizationId: ROOM_B }), expect.anything(), expect.anything()]);
  });

  it("the posted room never chooses the room: an invite from room B goes to the session's room B", async () => {
    inviteToRoom.mockResolvedValueOnce({ memberId: ID, inviteLink: "https://x.test/auth/callback?t=1", kind: "created" });
    const { fd } = trackedForm({ ...INVITE, room_id: ROOM_B });
    await inviteMember(undefined, fd);
    expect(inviteToRoom).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM_B }));
  });
});

describe("an action with bound arguments from another room", () => {
  const refused = async (p: Promise<unknown>) => {
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ActionError);
    expect((e as ActionError).code).toBe("room_changed");
  };

  for (const room of [ROOM_A, ""]) {
    it(`archive, release, deactivate and a new link with room "${room}" throw room_changed and touch nothing`, async () => {
      await refused(setTruckArchived(room, ID, true));
      await refused(releaseEquipment(room, ID));
      await refused(setMemberActive(room, ID, false));
      await refused(regenerateInviteLink(room, ID));
      expect(setArchived).not.toHaveBeenCalled();
      expect(issueLinkForMember).not.toHaveBeenCalled();
      expect(db).toEqual([]);
      expect(audit).not.toHaveBeenCalled();
    });
  }

  it("the control: archive in the session's room goes on", async () => {
    await setTruckArchived(ROOM_B, ID, true);
    expect(setArchived).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM_B }), expect.anything(), ID, true);
  });
});
