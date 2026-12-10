import type { Organization, OrganizationMember, Profile } from "@/types/database";
import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import { MODULES, type ModuleDef } from "@/lib/rights/modules";
import { homePath, noRoomRedirect } from "./home";
import type { SessionContext } from "./session";

function org(id: string, enabled: ModuleKey[] = ["loads", "trucks"]): Organization {
  return {
    id,
    name: `Room ${id}`,
    timezone: "America/Chicago",
    enabled_modules: enabled,
    settings: {},
    archived_at: null,
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
  };
}

function member(orgId: string, access: ModuleAccess = {}, isOwner = false): OrganizationMember {
  return {
    id: `m-${orgId}`,
    organization_id: orgId,
    user_id: "u1",
    is_owner: isOwner,
    is_active: true,
    title: null,
    module_access: access,
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
  };
}

const profile: Profile = { id: "u1", full_name: "Test User", theme: "system", timezone: null, release_seen: null, created_at: "", updated_at: "" };

function sessionWith(p: Partial<SessionContext> & Pick<SessionContext, "memberships" | "isPlatformAdmin">): SessionContext {
  const first = p.memberships[0] ?? null;
  return {
    userId: "u1",
    email: "u1@example.test",
    profile,
    organization: first?.organization ?? null,
    member: first?.member ?? null,
    timezone: first?.organization.timezone ?? "America/Chicago",
    displayTimezone: first?.organization.timezone ?? "America/Chicago",
    ...p,
  };
}

/** The real catalogue as imported, to prove the tests below never mutate it. */
const IMPORTED = structuredClone(MODULES);

/** The real catalogue with exactly `keys` marked as built. */
function built(keys: ModuleKey[]): ModuleDef[] {
  return MODULES.map((m) => ({ ...m, built: keys.includes(m.key) }));
}

describe("homePath (Review Focus 1)", () => {
  it("contract values: no room", () => {
    expect(homePath(sessionWith({ memberships: [], isPlatformAdmin: false }))).toBe("/no-room");
    expect(homePath(sessionWith({ memberships: [], isPlatformAdmin: true }))).toBe("/platform/rooms");
  });

  it("the real catalogue is not mutated by these tests", () => {
    expect(MODULES).toEqual(IMPORTED);
  });

  it("nothing built yet: profile settings", () => {
    const o = org("a");
    expect(homePath(sessionWith({ memberships: [{ organization: o, member: member("a", {}, true) }], isPlatformAdmin: false }), built([]))).toBe(
      "/settings/profile",
    );
  });

  it("first built module the member can view, in catalogue order", () => {
    const o = org("a", ["loads", "trucks"]);
    const s = sessionWith({ memberships: [{ organization: o, member: member("a", { trucks: "view" }) }], isPlatformAdmin: false });
    expect(homePath(s, built(["loads", "trucks"]))).toBe("/trucks");
    expect(homePath(s, built(["loads"]))).toBe("/settings/profile");
  });

  it("skips a module the room has disabled", () => {
    const o = org("a", ["trucks"]);
    const s = sessionWith({ memberships: [{ organization: o, member: member("a", {}, true) }], isPlatformAdmin: false });
    expect(homePath(s, built(["loads", "trucks"]))).toBe("/trucks");
  });

  it("a platform admin inside a room he is not a member of lands on the home screen when the room has a module with a group on it", () => {
    const s = sessionWith({ memberships: [], isPlatformAdmin: true, organization: org("b"), member: null });
    expect(homePath(s, built(["loads"]))).toBe("/home");
    expect(homePath(s, built(["trucks"]))).toBe("/trucks");
  });

  it("colleague point 13: whoever has a group on the home screen starts there", () => {
    const at = (enabled: ModuleKey[], access: ModuleAccess) => homePath(sessionWith({ memberships: [{ organization: org("a", enabled), member: member("a", access) }], isPlatformAdmin: false }));
    for (const m of ["loads", "accounting", "safety", "maintenance"] as const) expect(at([m, "trucks"], { [m]: "view", trucks: "view" })).toBe("/home");
    // Dispatch, drivers and trucks have no group of their own: the first module, as before.
    expect(at(["dispatch", "drivers", "trucks"], { dispatch: "view", drivers: "view", trucks: "view" })).toBe("/live");
    // A module the room has switched off, or one not granted, gives no home screen.
    expect(at(["trucks"], { loads: "view", trucks: "view" })).toBe("/trucks");
    expect(at(["loads", "trucks"], { trucks: "view" })).toBe("/trucks");
  });
});

describe("homePath for a platform admin entering a room (carried fix f)", () => {
  // A platform admin has every right everywhere, so the landing page must be chosen by what the room has switched on.
  const admin = (enabled: ModuleKey[]) => {
    const room = org("r9", enabled);
    return sessionWith({ memberships: [], isPlatformAdmin: true, organization: room, member: null, timezone: room.timezone });
  };

  it("lands on the first catalogue module the room has switched on, not the catalogue's first", () => {
    expect(MODULES[0].key).toBe("loads");
    expect(MODULES[1].key).toBe("dispatch");
    expect(homePath(admin(["dispatch"]), built(["loads", "dispatch"]))).toBe(MODULES[1].href);
  });

  it("with no built module switched on, the fallback", () => {
    expect(homePath(admin([]), built(["loads", "dispatch"]))).toBe("/settings/profile");
    expect(homePath(admin(["trucks"]), built(["loads", "dispatch"]))).toBe("/settings/profile");
  });
});

describe("noRoomRedirect (ACC-9)", () => {
  it("sends a person without a room to /no-room from any page, so the URL matches the card", () => {
    expect(noRoomRedirect("/settings/profile")).toBe("/no-room");
    expect(noRoomRedirect("/loads")).toBe("/no-room");
  });
  it("stays on /no-room, and shows the card in place when the path is unknown (no loop)", () => {
    expect(noRoomRedirect("/no-room")).toBeNull();
    expect(noRoomRedirect("")).toBeNull();
  });
});
