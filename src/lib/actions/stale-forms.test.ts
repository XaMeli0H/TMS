// R8: a form saved from a stale copy of the row changes nothing. The real
// updateMember and updateOrganization run against a tiny in-memory stand-in for
// the Supabase client that applies equality filters the way PostgREST does.
type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {};
const writes: { table: string; patch: Row }[] = [];
/** Runs once after the next single-row read: simulates another admin committing between the action's read and its update. */
let afterRead: (() => void) | null = null;

function from(table: string) {
  const filters: [string, unknown][] = [];
  let patch: Row | null = null;
  let head = false;
  const run = () => {
    const hit = (tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    // Only rows the update actually changed count as writes.
    if (patch && hit.length > 0) {
      writes.push({ table, patch });
      for (const r of hit) Object.assign(r, patch, { updated_at: "2026-11-14T13:00:00.000001+00:00" });
    }
    return { data: head ? null : hit.map((r) => ({ ...r })), count: hit.length, error: null };
  };
  const b = {
    select: (_c?: string, opts?: { head?: boolean }) => {
      head = !!opts?.head;
      return b;
    },
    eq: (k: string, v: unknown) => {
      filters.push([k, v]);
      return b;
    },
    update: (p: Row) => {
      patch = p;
      return b;
    },
    maybeSingle: async () => {
      const data = run().data?.[0] ?? null;
      const hook = afterRead;
      afterRead = null;
      hook?.();
      return { data, error: null };
    },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  };
  return b;
}

const ROOM = "00000000-0000-4000-8000-0000000000aa";
const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const MEMBER_ID = "00000000-0000-4000-8000-000000000004";
const V1 = "2026-11-14T12:00:00.123456+00:00";
const V2 = "2026-11-14T12:05:00.654321+00:00";

const owner = { id: OWNER_ID, organization_id: ROOM, user_id: "u1", is_owner: true, is_active: true, title: null, module_access: {}, created_at: V1, updated_at: V1 };
const room = { id: ROOM, name: "Demo Freight", timezone: "America/Chicago", enabled_modules: ["loads", "trucks"], settings: {}, archived_at: null, created_at: V1, updated_at: V1 };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/platform/room-invitations", () => ({ roomInvitation: async () => null, roomLiveOwners: async () => 2, roomRealOwners: async () => 2, liveRoomCount: async () => 1, changeRoomInvitation: vi.fn(), reissueRoomInvitation: vi.fn(), recordLinkDelivery: async () => undefined, warnIfEmailUnsetWithManyRooms: async () => undefined }));
vi.mock("@/lib/platform/invites", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({
    userId: "u1",
    isPlatformAdmin: false,
    member: { ...owner },
    // The session's copy of the room is the one read at the start of the request.
    organization: { ...room },
    timezone: "America/Chicago",
    memberships: [],
  }),
}));

import { updateOrganization } from "./organization";
import { updateMember } from "./team";

beforeEach(() => {
  writes.length = 0;
  afterRead = null;
  tables.organization_members = [
    { ...owner },
    { id: MEMBER_ID, organization_id: ROOM, user_id: "u4", is_owner: false, is_active: true, title: "Dispatcher", module_access: { loads: "view" }, created_at: V1, updated_at: V1 },
  ];
  tables.organizations = [{ ...room }];
});

function memberForm(updatedAt: string, access: object) {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("member_id", MEMBER_ID);
  f.set("updated_at", updatedAt);
  f.set("title", "Dispatcher");
  f.set("is_owner", "false");
  f.set("module_access", JSON.stringify(access));
  return f;
}

describe("updateMember with a stale form", () => {
  it("saves when the posted version is the current one", async () => {
    expect(await updateMember(undefined, memberForm(V1, { loads: "edit" }))).toEqual({ saved: true });
    expect(tables.organization_members[1].module_access).toEqual({ loads: "edit" });
  });

  it("refuses and writes nothing when someone changed the row meanwhile", async () => {
    tables.organization_members[1].updated_at = V2;
    tables.organization_members[1].module_access = { loads: "view", trucks: "edit" };
    const res = await updateMember(undefined, memberForm(V1, { loads: "edit" }));
    expect(res.error).toBe("This was changed by someone else. Reload and try again.");
    expect(writes).toEqual([]);
    expect(tables.organization_members[1].module_access).toEqual({ loads: "view", trucks: "edit" });
  });

  it("the UPDATE itself filters on the posted version: a change committed after the read is not overwritten", async () => {
    // The read sees the posted version (V1), so only the filtered UPDATE can catch the concurrent change.
    afterRead = () => {
      Object.assign(tables.organization_members[1], { updated_at: V2, module_access: { loads: "view", payroll: "edit" } });
    };
    const res = await updateMember(undefined, memberForm(V1, { loads: "edit" }));
    expect(res.error).toBe("This was changed by someone else. Reload and try again.");
    expect(writes).toEqual([]);
    expect(tables.organization_members[1].module_access).toEqual({ loads: "view", payroll: "edit" });
  });

  it("refuses a form without a version", async () => {
    const f = memberForm(V1, { loads: "edit" });
    f.delete("updated_at");
    expect((await updateMember(undefined, f)).error).toBeTruthy();
    expect(writes).toEqual([]);
  });
});

function companyForm(updatedAt: string) {
  const f = new FormData();
  f.set("room_id", ROOM);
  f.set("updated_at", updatedAt);
  f.set("name", "Demo Freight LLC");
  f.set("timezone", "America/Denver");
  return f;
}

describe("updateOrganization with a stale form", () => {
  it("saves when the posted version is the current one", async () => {
    expect(await updateOrganization(undefined, companyForm(V1))).toEqual({ saved: true });
    expect(tables.organizations[0].name).toBe("Demo Freight LLC");
  });

  it("refuses and writes nothing when the room changed meanwhile", async () => {
    tables.organizations[0].updated_at = V2;
    tables.organizations[0].name = "Renamed by someone else";
    const res = await updateOrganization(undefined, companyForm(V1));
    expect(res.error).toBe("This was changed by someone else. Reload and try again.");
    expect(writes).toEqual([]);
    expect(tables.organizations[0].name).toBe("Renamed by someone else");
  });
});
