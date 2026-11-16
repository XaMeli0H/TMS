// Decision logic of getSessionContext, tested on plain data (no Supabase).
import type { Organization, OrganizationMember, Profile } from "@/types/database";
import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import { hasModuleAccess, isBanned, resolveRooms, type SessionContext } from "./session";

function org(id: string, over: Partial<Organization> = {}): Organization {
  return {
    id,
    name: `Room ${id}`,
    timezone: "America/Chicago",
    enabled_modules: ["loads", "trucks"] as ModuleKey[],
    settings: {},
    archived_at: null,
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
    ...over,
  };
}

function member(orgId: string, over: Partial<OrganizationMember> = {}): OrganizationMember {
  return {
    id: `m-${orgId}`,
    organization_id: orgId,
    user_id: "u1",
    is_owner: false,
    is_active: true,
    title: null,
    module_access: {},
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
    ...over,
  };
}

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const rowA = { ...member(A), organization: org(A) };
const rowB = { ...member(B), organization: org(B) };

describe("resolveRooms", () => {
  it("cookie names one of the user's rooms: that room", () => {
    const r = resolveRooms({ rows: [rowA, rowB], cookieOrgId: B, isPlatformAdmin: false, cookieRoom: null });
    expect(r.organization?.id).toBe(B);
    expect(r.member?.organization_id).toBe(B);
    expect(r.memberships.map((m) => m.organization.id)).toEqual([A, B]);
  });

  it("no cookie or a foreign cookie: first membership", () => {
    expect(resolveRooms({ rows: [rowA, rowB], cookieOrgId: null, isPlatformAdmin: false, cookieRoom: null }).organization?.id).toBe(A);
    expect(resolveRooms({ rows: [rowA, rowB], cookieOrgId: C, isPlatformAdmin: false, cookieRoom: null }).organization?.id).toBe(A);
    expect(resolveRooms({ rows: [rowA], cookieOrgId: "garbage", isPlatformAdmin: false, cookieRoom: null }).organization?.id).toBe(A);
  });

  it("a non-admin cannot pick a foreign room even if it was loaded", () => {
    const r = resolveRooms({ rows: [rowA], cookieOrgId: C, isPlatformAdmin: false, cookieRoom: org(C) });
    expect(r.organization?.id).toBe(A);
  });

  it("Review Focus 2: a deactivated membership or an archived room is not a room", () => {
    const inactive = { ...member(A, { is_active: false }), organization: org(A) };
    const archived = { ...member(B), organization: org(B, { archived_at: "2026-11-14T10:00:00Z" }) };
    const r = resolveRooms({ rows: [inactive, archived], cookieOrgId: A, isPlatformAdmin: false, cookieRoom: null });
    expect(r.memberships).toEqual([]);
    expect(r.organization).toBeNull();
    expect(r.member).toBeNull();
  });

  it("membership whose room RLS no longer shows (null embed) is dropped", () => {
    const hidden = { ...member(A), organization: null };
    expect(resolveRooms({ rows: [hidden, rowB], cookieOrgId: A, isPlatformAdmin: false, cookieRoom: null }).organization?.id).toBe(B);
  });

  it("no memberships: no room", () => {
    const r = resolveRooms({ rows: [], cookieOrgId: null, isPlatformAdmin: false, cookieRoom: null });
    expect(r).toEqual({ memberships: [], organization: null, member: null });
  });

  it("platform admin: cookie selects any non-archived room, without a member row", () => {
    const r = resolveRooms({ rows: [rowA], cookieOrgId: C, isPlatformAdmin: true, cookieRoom: org(C) });
    expect(r.organization?.id).toBe(C);
    expect(r.member).toBeNull();
    expect(r.memberships.map((m) => m.organization.id)).toEqual([A]);
  });

  it("platform admin: own membership wins when the cookie names it", () => {
    const r = resolveRooms({ rows: [rowA], cookieOrgId: A, isPlatformAdmin: true, cookieRoom: null });
    expect(r.member?.organization_id).toBe(A);
  });

  it("platform admin: archived, missing or mismatched cookie room falls back", () => {
    expect(
      resolveRooms({ rows: [rowA], cookieOrgId: C, isPlatformAdmin: true, cookieRoom: org(C, { archived_at: "2026-11-14T10:00:00Z" }) })
        .organization?.id,
    ).toBe(A);
    expect(resolveRooms({ rows: [rowA], cookieOrgId: C, isPlatformAdmin: true, cookieRoom: null }).organization?.id).toBe(A);
    expect(resolveRooms({ rows: [rowA], cookieOrgId: C, isPlatformAdmin: true, cookieRoom: org(B) }).organization?.id).toBe(A);
    expect(resolveRooms({ rows: [], cookieOrgId: null, isPlatformAdmin: true, cookieRoom: null }).organization).toBeNull();
  });
});

const profile: Profile = { id: "u1", full_name: "", theme: "system", timezone: null, release_seen: null, created_at: "", updated_at: "" };

function session(access: ModuleAccess, over: Partial<SessionContext> = {}): SessionContext {
  const o = org(A);
  const m = member(A, { module_access: access });
  return {
    userId: "u1",
    email: "u1@example.test",
    profile,
    isPlatformAdmin: false,
    memberships: [{ organization: o, member: m }],
    organization: o,
    member: m,
    timezone: o.timezone,
    displayTimezone: o.timezone,
    ...over,
  };
}

describe("hasModuleAccess", () => {
  it("view by default; edit only with edit", () => {
    expect(hasModuleAccess(session({ loads: "view" }), "loads")).toBe(true);
    expect(hasModuleAccess(session({ loads: "view" }), "loads", "edit")).toBe(false);
    expect(hasModuleAccess(session({ loads: "edit" }), "loads", "view")).toBe(true);
    expect(hasModuleAccess(session({ loads: "edit" }), "loads", "edit")).toBe(true);
  });

  it("module not enabled in the room: no access", () => {
    expect(hasModuleAccess(session({ dispatch: "edit" }), "dispatch")).toBe(false);
  });

  it("no room or no member: no access", () => {
    expect(hasModuleAccess(session({ loads: "edit" }, { organization: null, member: null }), "loads")).toBe(false);
  });

  it("platform admin: every module the room has switched on, at every level, and admin always", () => {
    const s = session({}, { isPlatformAdmin: true, member: null, memberships: [] });
    expect(hasModuleAccess(s, "loads", "edit")).toBe(true);
    expect(hasModuleAccess(s, "trucks", "view")).toBe(true);
    expect(hasModuleAccess(s, "admin", "edit")).toBe(true);
  });

  // Final review A, Minor 10: a module the room has switched off is off for everyone.
  it("platform admin: a module the room has switched off is off for him too, member of the room or not", () => {
    for (const s of [
      session({}, { isPlatformAdmin: true, member: null, memberships: [] }),
      session({ dispatch: "edit", drivers: "edit" }, { isPlatformAdmin: true }),
      session({}, { isPlatformAdmin: true, member: member(A, { is_owner: true }) }),
    ]) {
      expect(hasModuleAccess(s, "dispatch", "view")).toBe(false);
      expect(hasModuleAccess(s, "drivers", "edit")).toBe(false);
      expect(hasModuleAccess(s, "accounting", "edit")).toBe(false);
      expect(hasModuleAccess(s, "admin", "edit")).toBe(true);
    }
  });

  it("platform admin without a room: only admin", () => {
    const s = session({}, { isPlatformAdmin: true, organization: null, member: null, memberships: [] });
    expect(hasModuleAccess(s, "loads", "view")).toBe(false);
    expect(hasModuleAccess(s, "admin", "edit")).toBe(true);
  });
});

describe("isBanned", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  it("a ban in the future signs the user out; none, past or malformed does not", () => {
    expect(isBanned("2126-11-14T12:00:00Z", now)).toBe(true);
    expect(isBanned("2026-11-14T12:00:01Z", now)).toBe(true);
    expect(isBanned("2026-11-14T11:59:59Z", now)).toBe(false);
    expect(isBanned(undefined, now)).toBe(false);
    expect(isBanned(null, now)).toBe(false);
    expect(isBanned("none", now)).toBe(false);
  });
});
