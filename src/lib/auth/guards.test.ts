// Decision logic of the guards, tested on plain data (no Supabase, no Next).
import type { Organization, OrganizationMember } from "@/types/database";
import { MODULES } from "@/lib/rights/modules";
import { deniedPath, guardVerdict } from "./guards";
import { homePath } from "./home";
import type { SessionContext } from "./session";

const room: Organization = {
  id: "o1",
  name: "Room",
  timezone: "America/Chicago",
  enabled_modules: ["loads"],
  settings: {},
  archived_at: null,
  created_at: "",
  updated_at: "",
};
const me: OrganizationMember = {
  id: "m1",
  organization_id: "o1",
  user_id: "u1",
  is_owner: false,
  is_active: true,
  title: null,
  module_access: { loads: "view" },
  created_at: "",
  updated_at: "",
};

function s(over: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u1",
    email: "",
    profile: { id: "u1", full_name: "", theme: "system", timezone: null, release_seen: null, created_at: "", updated_at: "" },
    isPlatformAdmin: false,
    memberships: [{ organization: room, member: me }],
    organization: room,
    member: me,
    timezone: room.timezone,
    displayTimezone: room.timezone,
    ...over,
  };
}

describe("guardVerdict", () => {
  it("no session: unauthenticated", () => {
    expect(guardVerdict(null, "loads", "view")).toBe("unauthenticated");
  });

  it("no room: no_room, even for a platform admin", () => {
    expect(guardVerdict(s({ organization: null, member: null, memberships: [] }), "loads", "view")).toBe("no_room");
    expect(guardVerdict(s({ organization: null, member: null, memberships: [], isPlatformAdmin: true }), "loads", "view")).toBe("no_room");
  });

  it("right level: ok; below it: forbidden", () => {
    expect(guardVerdict(s(), "loads", "view")).toBe("ok");
    expect(guardVerdict(s(), "loads", "edit")).toBe("forbidden");
    expect(guardVerdict(s(), "trucks", "view")).toBe("forbidden");
  });

  it("platform admin in a foreign room: ok", () => {
    expect(guardVerdict(s({ isPlatformAdmin: true, member: null, memberships: [] }), "loads", "edit")).toBe("ok");
  });

  // Final review A, Minor 10: pages (requireModule) and actions (assertModule) share this verdict.
  it("platform admin: a module the room has switched off is forbidden, admin is not", () => {
    const pa = s({ isPlatformAdmin: true, member: null, memberships: [] });
    expect(guardVerdict(pa, "trucks", "view")).toBe("forbidden");
    expect(guardVerdict(pa, "dispatch", "edit")).toBe("forbidden");
    expect(guardVerdict(pa, "admin", "edit")).toBe("ok");
  });
});

describe("deniedPath", () => {
  const withLoadsBuilt = MODULES.map((m) => ({ ...m, built: m.key === "loads" }));

  it("a view-only user refused edit on their home module goes to the profile, not back to it", () => {
    // Trucks has no group on the home screen, so this person starts on Trucks itself.
    const trucksRoom: Organization = { ...room, enabled_modules: ["trucks"] };
    const trucksOnly = s({ organization: trucksRoom, member: { ...me, module_access: { trucks: "view" } } });
    const withTrucksBuilt = MODULES.map((m) => ({ ...m, built: m.key === "trucks" }));
    expect(homePath(trucksOnly, withTrucksBuilt)).toBe("/trucks");
    expect(deniedPath(trucksOnly, "trucks", withTrucksBuilt)).toBe("/settings/profile");
  });

  it("refused a module, their own or another: the home screen for whoever has a group on it", () => {
    expect(homePath(s(), withLoadsBuilt)).toBe("/home");
    expect(deniedPath(s(), "loads", withLoadsBuilt)).toBe("/home");
    expect(deniedPath(s(), "trucks", withLoadsBuilt)).toBe("/home");
  });

  it("a platform admin refused a switched-off module goes where the room starts: the home screen with Loads on", () => {
    const pa = s({ isPlatformAdmin: true, member: null, memberships: [] });
    expect(deniedPath(pa, "trucks", withLoadsBuilt)).toBe("/home");
  });

  it("no room: /no-room", () => {
    expect(deniedPath(s({ organization: null, member: null, memberships: [] }), "loads", withLoadsBuilt)).toBe("/no-room");
  });
});
