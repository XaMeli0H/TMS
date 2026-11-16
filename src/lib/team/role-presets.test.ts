import { describe, expect, it } from "vitest";
import { MODULE_KEYS, type ModuleKey } from "@/lib/rights/modules";
import type { LevelChoice } from "@/lib/team/rules";
import { presetAccess, ROLE_PRESETS } from "./role-presets";

const all = (level: Record<LevelChoice, boolean>) => Object.fromEntries(MODULE_KEYS.map((k) => [k, level])) as Record<ModuleKey, Record<LevelChoice, boolean>>;
const FULL = all({ none: true, view: true, edit: true });
const preset = (key: string) => ROLE_PRESETS.find((p) => p.key === key)!;
const rows = (keys: readonly ModuleKey[], off: readonly ModuleKey[] = []) => keys.map((key) => ({ key, off: off.includes(key) }));

describe("role presets", () => {
  it("names only real modules and never gives Settings", () => {
    for (const p of ROLE_PRESETS) {
      for (const k of Object.keys(p.access)) expect(MODULE_KEYS).toContain(k);
      expect(p.access.admin).toBeUndefined();
    }
  });

  it("a fleet manager edits the fleet and repairs and only reads loads", () => {
    expect(presetAccess(preset("fleet_manager"), rows(MODULE_KEYS), FULL)).toEqual({
      loads: "view", dispatch: "view", places: "view", drivers: "edit", trucks: "edit", trailers: "edit", maintenance: "edit", safety: "view", reports: "view",
    });
  });

  it("drops rows the room does not show", () => {
    expect(presetAccess(preset("accounting"), rows(["loads", "accounting"]), FULL)).toEqual({ loads: "view", accounting: "edit" });
  });

  it("never sets a level for a module switched off for the room (its row shows \"Off for this company\")", () => {
    expect(presetAccess(preset("safety"), rows(MODULE_KEYS, ["safety", "maintenance"]), FULL)).toEqual({
      loads: "view", dispatch: "view", drivers: "edit", trucks: "edit", trailers: "edit",
    });
  });

  it("falls to the level the inviting person may give", () => {
    const viewOnly = all({ none: true, view: true, edit: false });
    expect(presetAccess(preset("dispatcher"), rows(["loads", "drivers"]), viewOnly)).toEqual({ loads: "view", drivers: "view" });
    const nothing = all({ none: true, view: false, edit: false });
    expect(presetAccess(preset("dispatcher"), rows(["loads"]), nothing)).toEqual({});
  });
});
