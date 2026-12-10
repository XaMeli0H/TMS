import type { SessionContext } from "@/lib/auth/session";
import type { ModuleAccess, ModuleDef, ModuleKey } from "@/lib/rights/modules";
import type { Organization, OrganizationMember } from "@/types/database";
import { activeNavKey, isPlatformView, navFor, navModeFor } from "./nav";

const ORG = "00000000-0000-4000-8000-00000000000a";

function org(enabled: ModuleKey[]): Organization {
  return {
    id: ORG,
    name: "Room A",
    timezone: "America/Chicago",
    enabled_modules: enabled,
    settings: {},
    archived_at: null,
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
  };
}

function member(access: ModuleAccess, over: Partial<OrganizationMember> = {}): OrganizationMember {
  return {
    id: "m1",
    organization_id: ORG,
    user_id: "u1",
    is_owner: false,
    is_active: true,
    title: null,
    module_access: access,
    created_at: "2026-11-14T00:00:00Z",
    updated_at: "2026-11-14T00:00:00Z",
    ...over,
  };
}

function session(over: Partial<SessionContext> = {}): SessionContext {
  const organization = org(["loads", "dispatch", "drivers", "trucks"]);
  const m = member({ loads: "view", dispatch: "edit", drivers: "view", trucks: "view" });
  return {
    userId: "u1",
    email: "a@example.com",
    profile: { id: "u1", full_name: "Alex Moore", theme: "system", timezone: null, release_seen: null, created_at: "", updated_at: "" },
    isPlatformAdmin: false,
    memberships: [{ organization, member: m }],
    organization,
    member: m,
    timezone: "America/Chicago",
    displayTimezone: "America/Chicago",
    ...over,
  };
}

// A catalogue where some modules are built, so the filter has something to filter.
const CATALOGUE: ModuleDef[] = [
  { key: "loads", label: "Loads", group: "operations", href: "/loads", icon: "box", built: true },
  { key: "dispatch", label: "Live map", group: "operations", href: "/live", icon: "pin", built: false },
  { key: "drivers", label: "Drivers", group: "fleet", href: "/drivers", icon: "user", built: true },
  { key: "trucks", label: "Trucks", group: "fleet", href: "/trucks", icon: "truck", built: true },
  { key: "customers", label: "Customers", group: "company", href: "/customers", icon: "building", built: true },
  { key: "admin", label: "Settings", group: "settings", href: null, icon: "settings", built: true },
];

const keys = (groups: ReturnType<typeof navFor>) => groups.flatMap((g) => g.items.map((i) => i.key));

describe("navFor", () => {
  it("hides modules that are not built, not enabled in the room, or not granted", () => {
    // trucks: built and enabled but not granted; dispatch: granted but not built;
    // customers: built but not enabled in the room; drivers and loads: shown.
    const s = session({ member: member({ loads: "view", dispatch: "edit", drivers: "view" }) });
    expect(keys(navFor(s, CATALOGUE))).toEqual(["home", "loads", "drivers", "settings"]);
  });

  it("does not show a module the room has not enabled, even to a platform admin or an owner", () => {
    expect(keys(navFor(session({ isPlatformAdmin: true }), CATALOGUE))).not.toContain("customers");
    // An owner may edit drivers and trucks, so Import follows Settings (Phase 12); loads edit gives Unconfirmed uploads (decision 14).
    expect(keys(navFor(session({ member: member({}, { is_owner: true }) }), CATALOGUE))).toEqual(["home", "loads", "documents", "fleet", "drivers", "trucks", "settings", "import"]);
  });

  it("puts Import after Settings for edit on at least one importable section, and only then (Phase 12)", () => {
    const settingsGroup = (s: SessionContext) => navFor(s, CATALOGUE).at(-1)!.items.map((i) => [i.key, i.label, i.href, i.icon]);
    expect(settingsGroup(session({ member: member({ trucks: "edit" }) }))).toEqual([
      ["settings", "Settings", "/settings/profile", "settings"],
      ["import", "Import", "/import", "upload"],
    ]);
    // View-only rights, or edit on modules that are not imported, give no Import.
    expect(keys(navFor(session({ member: member({ trucks: "view", drivers: "view", loads: "view", dispatch: "edit" }) }), CATALOGUE))).not.toContain("import");
    // Loads edit imports the load history (2026-11-18).
    expect(keys(navFor(session({ member: member({ loads: "edit" }) }), CATALOGUE))).toContain("import");
    // Edit on a section the room has switched off does not count.
    expect(keys(navFor(session({ member: member({ customers: "edit" }) }), CATALOGUE))).not.toContain("import");
    expect(keys(navFor(session({ organization: org(["customers"]), member: member({ customers: "edit" }) }), CATALOGUE))).toContain("import");
    // A platform admin in a room imports what the room has on; no room, no Import.
    expect(keys(navFor(session({ isPlatformAdmin: true, member: null }), CATALOGUE))).toContain("import");
    expect(keys(navFor(session({ isPlatformAdmin: true, organization: null, member: null, memberships: [] }), CATALOGUE))).not.toContain("import");
    expect(activeNavKey(navFor(session({ member: member({ trucks: "edit" }) }), CATALOGUE), "/import/runs")).toBe("import");
  });

  it("keeps catalogue order inside named groups and drops empty groups", () => {
    const groups = navFor(session(), CATALOGUE);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Operations", "Fleet", "Settings"]);
    expect(groups[2].items.map((i) => [i.label, i.href, i.icon])).toEqual([
      ["Fleet", "/fleet", "users"],
      ["Drivers", "/drivers", "user"],
      ["Trucks", "/trucks", "truck"],
    ]);
  });

  it("puts Home first for whoever has a group on the home screen, and only them (colleague point 13)", () => {
    const groups = navFor(session(), CATALOGUE);
    expect(groups[0]).toEqual({ key: "home", label: "Today", items: [{ key: "home", label: "Home", href: "/home", icon: "home" }] });
    expect(activeNavKey(groups, "/home")).toBe("home");
    // Drivers and trucks have no group there; neither has Loads while it is not built, or with no room.
    expect(keys(navFor(session({ member: member({ drivers: "view", trucks: "view" }) }), CATALOGUE))).not.toContain("home");
    expect(keys(navFor(session(), CATALOGUE.map((m) => (m.key === "loads" ? { ...m, built: false } : m))))).not.toContain("home");
    expect(keys(navFor(session({ isPlatformAdmin: true, organization: null, member: null, memberships: [] }), CATALOGUE))).not.toContain("home");
  });

  it("puts Fleet first in the Fleet group for whoever sees trucks, and only them", () => {
    expect(keys(navFor(session(), CATALOGUE))).toContain("fleet");
    expect(keys(navFor(session({ member: member({ loads: "view", drivers: "view" }) }), CATALOGUE))).not.toContain("fleet");
    expect(activeNavKey(navFor(session(), CATALOGUE), "/fleet/history")).toBe("fleet");
    expect(activeNavKey(navFor(session(), CATALOGUE), "/trucks")).toBe("trucks");
  });

  it("puts Files in Back office for whoever may view Safety or Accounting, and only them", () => {
    const files = (access: ModuleAccess) =>
      navFor(session({ organization: org(["loads", "safety", "accounting"]), member: member(access) })).find((g) => g.key === "backOffice")?.items.map((i) => i.key) ?? [];
    expect(files({ safety: "view" })).toEqual(["safety", "files"]);
    expect(files({ accounting: "view" })).toEqual(["accounting", "files"]);
    expect(files({ loads: "edit" })).toEqual([]);
  });

  it("puts Planner right under Live map, for exactly the people who see Live map (Phase 9)", () => {
    const built = CATALOGUE.map((m) => (m.key === "dispatch" ? { ...m, built: true } : m));
    const groups = navFor(session(), built);
    expect(groups[1].items.map((i) => [i.key, i.label, i.href, i.icon])).toEqual([
      ["loads", "Loads", "/loads", "box"],
      ["dispatch", "Live map", "/live", "pin"],
      ["planner", "Planner", "/planner", "cal"],
    ]);
    expect(activeNavKey(groups, "/planner")).toBe("planner");
    // No dispatch right, dispatch not built, or dispatch off in the room: no Planner either.
    expect(keys(navFor(session({ member: member({ loads: "edit" }) }), built))).not.toContain("planner");
    expect(keys(navFor(session(), CATALOGUE))).not.toContain("planner");
    expect(keys(navFor(session({ organization: org(["loads"]) }), built))).not.toContain("planner");
  });

  it("shows the Platform group only to platform admins", () => {
    expect(navFor(session(), CATALOGUE).some((g) => g.key === "platform")).toBe(false);
    const admin = navFor(session({ isPlatformAdmin: true }), CATALOGUE);
    const platform = admin.find((g) => g.key === "platform");
    expect(platform?.items).toEqual([
      expect.objectContaining({ key: "platform", href: "/platform/rooms" }),
      expect.objectContaining({ key: "platform-settings", label: "Platform settings", href: "/platform/settings" }),
    ]);
  });

  it("always shows Settings", () => {
    const expectSettingsOnly = (s: SessionContext) => {
      const groups = navFor(s, CATALOGUE);
      expect(keys(groups)).toContain("settings");
      expect(groups.at(-1)?.items).toEqual([expect.objectContaining({ key: "settings", href: "/settings/profile" })]);
    };
    expectSettingsOnly(session());
    expectSettingsOnly(session({ member: member({}) }));
    expectSettingsOnly(session({ organization: null, member: null, memberships: [] }));
    // A catalogue with no built module: Settings alone.
    expect(keys(navFor(session(), CATALOGUE.map((m) => ({ ...m, built: false }))))).toEqual(["settings"]);
  });

  it("shows no module without a room or with an inactive membership", () => {
    expect(keys(navFor(session({ organization: null, member: null, memberships: [] }), CATALOGUE))).toEqual(["settings"]);
    expect(keys(navFor(session({ member: member({ loads: "edit" }, { is_active: false }) }), CATALOGUE))).toEqual(["settings"]);
  });
});

describe("isPlatformView", () => {
  it("a platform admin in a room he does not belong to sees the pill", () => {
    expect(isPlatformView(session({ isPlatformAdmin: true, memberships: [], member: null }))).toBe(true);
  });

  it("no pill for a platform admin who is a member there, without a room, or for a member", () => {
    expect(isPlatformView(session({ isPlatformAdmin: true }))).toBe(false);
    expect(isPlatformView(session({ isPlatformAdmin: true, memberships: [], organization: null, member: null }))).toBe(false);
    expect(isPlatformView(session())).toBe(false);
  });
});

describe("navModeFor", () => {
  it("the saved cookie wins; without one every page, the live map included, opens with the full menu", () => {
    expect(navModeFor("/live", undefined)).toBe("full");
    expect(navModeFor("/live", "full")).toBe("full");
    expect(navModeFor("/loads", undefined)).toBe("full");
    expect(navModeFor("/loads", "rail")).toBe("rail");
    expect(navModeFor("/live/anything", undefined)).toBe("full");
  });

  it("an unknown cookie value or path counts as none", () => {
    expect(navModeFor("/live", "sideways")).toBe("full");
    expect(navModeFor("/loads", "sideways")).toBe("full");
    expect(navModeFor("", undefined)).toBe("full");
    expect(navModeFor("/lively", undefined)).toBe("full");
  });
});

describe("Unconfirmed uploads (Phase 4, task 6)", () => {
  const withRoom = (enabled: ModuleKey[], access: ModuleAccess) => {
    const organization = org(enabled);
    const m = member(access);
    return session({ organization, member: m, memberships: [{ organization, member: m }] });
  };

  it("sits right under Loads for loads and accounting viewers", () => {
    const groups = navFor(withRoom(["loads", "drivers", "accounting"], { loads: "view", accounting: "view", drivers: "view" }), CATALOGUE);
    expect(groups[1].items.map((i) => [i.key, i.label, i.href])).toEqual([
      ["loads", "Loads", "/loads"],
      ["documents", "Unconfirmed uploads", "/loads/documents"],
    ]);
  });

  it("decision 14: dispatchers (loads edit) have it too, also with Accounting switched off", () => {
    expect(keys(navFor(withRoom(["loads", "accounting"], { loads: "edit" }), CATALOGUE))).toContain("documents");
    expect(keys(navFor(withRoom(["loads"], { loads: "edit", accounting: "edit" }), CATALOGUE))).toContain("documents");
  });

  it("is not there for loads view without accounting view, with Accounting switched off for a viewer, or without Loads", () => {
    expect(keys(navFor(withRoom(["loads", "accounting"], { loads: "view" }), CATALOGUE))).not.toContain("documents");
    expect(keys(navFor(withRoom(["loads"], { loads: "view", accounting: "edit" }), CATALOGUE))).not.toContain("documents");
    expect(keys(navFor(withRoom(["loads", "accounting"], { accounting: "edit" }), CATALOGUE))).not.toContain("documents");
  });

  it("marks only the queue as current on its page, and Loads on the loads list", () => {
    const groups = navFor(withRoom(["loads", "accounting"], { loads: "view", accounting: "view" }), CATALOGUE);
    expect(activeNavKey(groups, "/loads/documents")).toBe("documents");
    expect(activeNavKey(groups, "/loads")).toBe("loads");
    expect(activeNavKey(groups, "/loads/documents/x/file")).toBe("documents");
    expect(activeNavKey(groups, "/settings/team")).toBe("settings");
    expect(activeNavKey(groups, "/nowhere")).toBeNull();
  });
});
