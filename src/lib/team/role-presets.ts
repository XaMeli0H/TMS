import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";
import type { LevelChoice } from "@/lib/team/rules";

/**
 * Starting points for the rights matrix when inviting someone: the jobs of a
 * carrier's office. A preset only fills the form (title and rows); what is
 * stored is the matrix the admin submits, so a preset is not a role in the
 * database and changing one here changes nobody's rights.
 */
export interface RolePreset {
  key: "dispatcher" | "fleet_manager" | "accounting" | "safety";
  label: string;
  access: ModuleAccess;
}

export const ROLE_PRESETS: readonly RolePreset[] = [
  {
    key: "dispatcher",
    label: "Dispatcher",
    access: { loads: "edit", dispatch: "edit", customers: "edit", places: "edit", drivers: "view", trucks: "view", trailers: "view", maintenance: "view" },
  },
  {
    key: "fleet_manager",
    label: "Fleet manager",
    access: { loads: "view", dispatch: "view", places: "view", drivers: "edit", trucks: "edit", trailers: "edit", maintenance: "edit", safety: "view", reports: "view" },
  },
  {
    key: "accounting",
    label: "Accounting",
    access: { loads: "view", customers: "edit", drivers: "view", accounting: "edit", payroll: "edit", reports: "view" },
  },
  {
    key: "safety",
    label: "Safety",
    access: { loads: "view", dispatch: "view", drivers: "edit", trucks: "edit", trailers: "edit", safety: "edit", maintenance: "view" },
  },
];

/**
 * The preset as the inviting person may give it: modules without a row, and
 * rows of modules switched off for the room (`off`: shown as "Off for this
 * company"), get nothing; a level above the person's own ceiling falls to the
 * highest one they may pick (edit, then view, then nothing).
 */
export function presetAccess(preset: RolePreset, rows: readonly { key: ModuleKey; off?: boolean }[], allowed: Record<ModuleKey, Record<LevelChoice, boolean>>): ModuleAccess {
  const out: ModuleAccess = {};
  for (const { key, off } of rows) {
    if (off) continue;
    const want = preset.access[key];
    if (!want) continue;
    if (want === "edit" && allowed[key].edit) out[key] = "edit";
    else if (allowed[key].view) out[key] = "view";
  }
  return out;
}
