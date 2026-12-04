import type { SessionContext } from "@/lib/auth/session";
import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import { canSeeFiles, folderKeysFor } from "./access";

const session = (access: ModuleAccess, enabled: ModuleKey[] = ["safety", "accounting"], isPlatformAdmin = false) =>
  ({
    isPlatformAdmin,
    organization: { id: "o", enabled_modules: enabled },
    member: isPlatformAdmin ? null : { organization_id: "o", is_active: true, is_owner: false, module_access: access },
  }) as unknown as SessionContext;

describe("files access", () => {
  it("safety sees the safety folders, accounting sees its own, neither sees none", () => {
    expect(folderKeysFor(session({ safety: "view" }), "view")).toHaveLength(7);
    expect(folderKeysFor(session({ accounting: "view" }), "view")).toEqual(["accounting", "factoring"]);
    expect(folderKeysFor(session({ loads: "edit" }), "view")).toEqual([]);
    expect(canSeeFiles(session({ loads: "edit" }))).toBe(false);
    expect(canSeeFiles(session({ accounting: "view" }))).toBe(true);
  });
  it("editing needs edit", () => {
    expect(folderKeysFor(session({ safety: "view", accounting: "edit" }), "edit")).toEqual(["accounting", "factoring"]);
  });
  it("a module switched off hides its folders from everyone", () => {
    expect(canSeeFiles(session({}, ["loads"], true))).toBe(false);
    expect(folderKeysFor(session({}, ["accounting"], true), "edit")).toEqual(["accounting", "factoring"]);
  });
});
