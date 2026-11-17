// updateMember and one's own rights (fix round 1, ruling 4): the form locks one's own rights rows
// ("You can't change your own rights."); a posted change to them is refused by the pure rule before
// anything is written, while one's own title with unchanged rights is still saved.
import { errorMessage } from "@/lib/errors/messages";

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const SELF = "00000000-0000-4000-8000-000000000002";
const V1 = "2026-11-14T12:00:00.123456+00:00";

const writes: Record<string, unknown>[] = [];
const recordAuditEvent = vi.fn(async (e: unknown) => void e);
const self = { id: SELF, organization_id: ROOM, user_id: "u2", is_owner: false, is_active: true, title: "Dispatcher", module_access: { admin: "edit", loads: "view" }, created_at: V1, updated_at: V1 };
const session = { userId: "u2", isPlatformAdmin: false, member: { ...self }, organization: { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: ["loads"], settings: {}, archived_at: null, created_at: V1, updated_at: V1 }, timezone: "America/Chicago", memberships: [] };

function from() {
  let patch: Record<string, unknown> | null = null;
  const filters: Record<string, unknown> = {};
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => ((filters[k] = v), b),
    update: (p: Record<string, unknown>) => ((patch = p), b),
    maybeSingle: async () => ({ data: filters.id === SELF ? { ...self } : null, error: null }),
    then: (ok: (v: unknown) => unknown) => {
      if (patch) writes.push(patch);
      return Promise.resolve({ data: patch ? [{ id: SELF }] : [], count: 1, error: null }).then(ok);
    },
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => recordAuditEvent(e) }));
vi.mock("@/lib/platform/room-invitations", () => ({ roomInvitation: async () => null, roomLiveOwners: async () => 2, roomRealOwners: async () => 2, liveRoomCount: async () => 1, changeRoomInvitation: vi.fn(), reissueRoomInvitation: vi.fn(), recordLinkDelivery: async () => undefined, warnIfEmailUnsetWithManyRooms: async () => undefined }));
vi.mock("@/lib/platform/invites", () => ({ deactivateMember: vi.fn(), inviteToRoom: vi.fn(), issueLinkForMember: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => session }));

import { updateMember } from "./team";

function form(title: string, access: Record<string, string>): FormData {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("member_id", SELF);
  f.set("updated_at", V1);
  f.set("title", title);
  f.set("is_owner", "false");
  f.set("module_access", JSON.stringify(access));
  return f;
}

beforeEach(() => {
  writes.length = 0;
  recordAuditEvent.mockClear();
});

describe("updateMember on one's own row", () => {
  it("a raised module is refused with the form's sentence; nothing is written or audited", async () => {
    await expect(updateMember(undefined, form("Dispatcher", { admin: "edit", loads: "edit" }))).resolves.toEqual({ error: "You can't change your own rights." });
    expect(writes).toEqual([]);
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("a lowered module is refused the same way", async () => {
    await expect(updateMember(undefined, form("Dispatcher", { admin: "edit" }))).resolves.toEqual({ error: errorMessage("self_rights") });
    expect(writes).toEqual([]);
  });

  it("one's own title with unchanged rights is saved", async () => {
    await expect(updateMember(undefined, form("Lead dispatcher", { admin: "edit", loads: "view" }))).resolves.toEqual({ saved: true });
    expect(writes).toEqual([{ title: "Lead dispatcher" }]);
    expect(recordAuditEvent).toHaveBeenCalledTimes(1);
  });

  it("a level posted for a module switched off for the room is dropped; the stored rights stand", async () => {
    await expect(updateMember(undefined, form("Lead dispatcher", { admin: "edit", loads: "view", safety: "edit" }))).resolves.toEqual({ saved: true });
    expect(writes).toEqual([{ title: "Lead dispatcher" }]);
  });
});
