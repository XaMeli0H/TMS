import { accessLevel, checkGrant, isOrgAdmin, sanitizeModuleAccess } from "./access";
import { DEFAULT_ENABLED_MODULES, MODULE_KEYS, MODULES, rightsHint, unbuiltModuleLabels } from "./modules";

describe("accessLevel", () => {
  it("contract values", () => {
    expect(accessLevel({ is_owner: false, is_active: true, module_access: { loads: "view" } }, ["loads"], "loads")).toBe("view");
    expect(accessLevel({ is_owner: false, is_active: true, module_access: { loads: "edit" } }, [], "loads")).toBeNull(); // module disabled in room
    expect(accessLevel({ is_owner: true, is_active: true, module_access: {} }, ["loads"], "loads")).toBe("edit");
    expect(accessLevel({ is_owner: true, is_active: false, module_access: {} }, ["loads"], "loads")).toBeNull();
  });

  it("admin:edit gives edit on every enabled module", () => {
    expect(accessLevel({ is_owner: false, is_active: true, module_access: { admin: "edit" } }, ["trucks"], "trucks")).toBe("edit");
    expect(accessLevel({ is_owner: false, is_active: true, module_access: { admin: "edit" } }, [], "trucks")).toBeNull();
  });

  it("admin:view gives nothing beyond the admin module itself", () => {
    const m = { is_owner: false, is_active: true, module_access: { admin: "view" as const } };
    expect(accessLevel(m, ["trucks"], "trucks")).toBeNull();
    expect(accessLevel(m, [], "admin")).toBe("view");
  });

  it("admin is always enabled, even when not listed", () => {
    expect(accessLevel({ is_owner: true, is_active: true, module_access: {} }, [], "admin")).toBe("edit");
    expect(accessLevel({ is_owner: false, is_active: true, module_access: { admin: "edit" } }, [], "admin")).toBe("edit");
  });

  it("no key means no access", () => {
    expect(accessLevel({ is_owner: false, is_active: true, module_access: {} }, ["loads"], "loads")).toBeNull();
  });

  it("ignores a malformed level that slipped past the types", () => {
    const m = { is_owner: false, is_active: true, module_access: { loads: "root" } as never };
    expect(accessLevel(m, ["loads"], "loads")).toBeNull();
  });
});

describe("isOrgAdmin", () => {
  it("owner or admin:edit, and active", () => {
    expect(isOrgAdmin({ is_owner: true, is_active: true, module_access: {} })).toBe(true);
    expect(isOrgAdmin({ is_owner: false, is_active: true, module_access: { admin: "edit" } })).toBe(true);
    expect(isOrgAdmin({ is_owner: false, is_active: true, module_access: { admin: "view" } })).toBe(false);
    expect(isOrgAdmin({ is_owner: true, is_active: false, module_access: {} })).toBe(false);
    expect(isOrgAdmin({ is_owner: false, is_active: true, module_access: { loads: "edit" } })).toBe(false);
  });
});

describe("checkGrant", () => {
  it("contract value: cannot grant above own level", () => {
    expect(checkGrant({ is_owner: false, module_access: { loads: "view" } }, { loads: "edit" })).toEqual({ ok: false, module: "loads" });
  });

  it("may grant up to own level", () => {
    expect(checkGrant({ is_owner: false, module_access: { loads: "edit" } }, { loads: "edit" })).toEqual({ ok: true });
    expect(checkGrant({ is_owner: false, module_access: { loads: "edit" } }, { loads: "view" })).toEqual({ ok: true });
    expect(checkGrant({ is_owner: false, module_access: { loads: "view" } }, {})).toEqual({ ok: true });
  });

  it("cannot grant a module one does not have, admin included", () => {
    expect(checkGrant({ is_owner: false, module_access: { loads: "edit" } }, { trucks: "view" })).toEqual({ ok: false, module: "trucks" });
    expect(checkGrant({ is_owner: false, module_access: { loads: "edit" } }, { admin: "edit" })).toEqual({ ok: false, module: "admin" });
    expect(checkGrant({ is_owner: false, module_access: { admin: "view" } }, { admin: "edit" })).toEqual({ ok: false, module: "admin" });
  });

  it("owner and admin:edit may grant anything", () => {
    const all = Object.fromEntries(MODULE_KEYS.map((k) => [k, "edit"]));
    expect(checkGrant({ is_owner: true, module_access: {} }, all)).toEqual({ ok: true });
    expect(checkGrant({ is_owner: false, module_access: { admin: "edit" } }, all)).toEqual({ ok: true });
  });

  it("reports the first offending module in catalogue order", () => {
    expect(checkGrant({ is_owner: false, module_access: {} }, { reports: "view", loads: "view" })).toEqual({ ok: false, module: "loads" });
  });

  describe("with the member's previous rights", () => {
    const granter = { is_owner: false, module_access: { loads: "view" as const } };

    it("keeping a level above the granter's own is a harmless re-save", () => {
      expect(checkGrant(granter, { loads: "edit", payroll: "edit" }, { loads: "edit", payroll: "edit" })).toEqual({ ok: true });
    });

    it("lowering or removing is always allowed", () => {
      expect(checkGrant(granter, { loads: "view" }, { loads: "edit", payroll: "edit" })).toEqual({ ok: true });
      expect(checkGrant(granter, {}, { loads: "edit", admin: "edit" })).toEqual({ ok: true });
    });

    it("an increase is still checked against the granter's ceiling", () => {
      expect(checkGrant(granter, { loads: "edit", payroll: "edit" }, { payroll: "edit" })).toEqual({ ok: false, module: "loads" });
      expect(checkGrant(granter, { payroll: "edit" }, { payroll: "view" })).toEqual({ ok: false, module: "payroll" });
      expect(checkGrant(granter, { loads: "view", trucks: "view" }, { loads: "edit" })).toEqual({ ok: false, module: "trucks" });
    });

    it("an increase up to the granter's level is fine", () => {
      expect(checkGrant(granter, { loads: "view", payroll: "edit" }, { payroll: "edit" })).toEqual({ ok: true });
    });

    it("no previous behaves as before (everything requested counts as new)", () => {
      expect(checkGrant(granter, { loads: "edit" }, undefined)).toEqual({ ok: false, module: "loads" });
      expect(checkGrant(granter, { loads: "edit" }, {})).toEqual({ ok: false, module: "loads" });
    });

    it("owner and admin:edit still grant anything", () => {
      const all = Object.fromEntries(MODULE_KEYS.map((k) => [k, "edit"]));
      expect(checkGrant({ is_owner: true, module_access: {} }, all, {})).toEqual({ ok: true });
      expect(checkGrant({ is_owner: false, module_access: { admin: "edit" } }, all, {})).toEqual({ ok: true });
    });
  });
});

describe("sanitizeModuleAccess", () => {
  it("contract value: drops unknown keys and values", () => {
    expect(sanitizeModuleAccess({ loads: "edit", hack: "edit", trucks: "root" })).toEqual({ loads: "edit" });
  });

  it("anything that is not a plain object becomes {}", () => {
    for (const raw of [null, undefined, "edit", 42, ["loads"], true]) expect(sanitizeModuleAccess(raw)).toEqual({});
  });

  it("does not pick up inherited keys", () => {
    const raw = Object.create({ loads: "edit" }) as object;
    expect(sanitizeModuleAccess(raw)).toEqual({});
  });
});

describe("module catalogue", () => {
  it("MODULES covers every key once, in a fixed order", () => {
    expect(MODULES.map((m) => m.key).sort()).toEqual([...MODULE_KEYS].sort());
    // Exactly the modules whose screens have landed (each task that lands one adds it here).
    expect(MODULES.filter((m) => m.built).map((m) => m.key)).toEqual(["loads", "dispatch", "drivers", "trucks", "trailers", "customers", "places", "accounting", "payroll", "safety", "maintenance", "reports"]);
    expect(MODULES.find((m) => m.key === "admin")).toMatchObject({ label: "Settings", group: "settings", href: null });
    expect(MODULES.find((m) => m.key === "dispatch")).toMatchObject({ label: "Live map", href: "/live", icon: "pin" });
  });

  it("Accounting has its own page since Phase 5: a menu entry, no summary line", () => {
    const accounting = MODULES.find((m) => m.key === "accounting")!;
    expect(accounting).toMatchObject({ built: true, href: "/accounting", group: "backOffice" });
    expect(accounting.summary).toBeUndefined();
    expect(MODULES.filter((m) => m.summary).map((m) => m.key)).toEqual([]);
    // Phase 6: Reports has its page too. Phase 7: Safety. Phase 8: Maintenance. Phase 10: Payroll, the last one.
    expect(unbuiltModuleLabels()).toEqual([]);
    expect(MODULES.find((m) => m.key === "reports")).toMatchObject({ built: true, href: "/reports", group: "backOffice" });
  });

  it("the rights matrix says what Accounting covers, and when a module is off for the room", () => {
    const m = (k: string) => MODULES.find((x) => x.key === k)!;
    expect(rightsHint(m("accounting"), ["loads", "accounting"])).toBeUndefined();
    expect(rightsHint(m("accounting"), ["loads"])).toBe("Off for this company");
    expect(rightsHint(m("loads"), ["loads"])).toBeUndefined();
    expect(rightsHint(m("payroll"), ["loads"])).toBe("Off for this company");
    expect(rightsHint(m("admin"), [])).toBe("Edit gives full access to every module.");
  });

  it("DEFAULT_ENABLED_MODULES is every key except admin", () => {
    expect(DEFAULT_ENABLED_MODULES).toEqual(MODULE_KEYS.filter((k) => k !== "admin"));
  });
});
