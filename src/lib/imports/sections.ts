// The sections of Import (Phase 12): which master-data modules can be
// imported, and who may import what. Pure: the menu, the page and the actions
// import it. Each section is the module of the same name: importing trucks
// needs trucks at edit, and so on (the design: "право на раздел — edit
// соответствующего модуля").
import { ActionError } from "@/lib/actions/action-error";
import { hasModuleAccess } from "@/lib/auth/module-access";

/** The master-data sections: matched, filled and updated record by record (fields.ts, match.ts). */
export const MASTER_SECTIONS = ["trucks", "trailers", "drivers", "customers", "places"] as const;
export type MasterSection = (typeof MASTER_SECTIONS)[number];

/**
 * Every section, in the order the screen lists them: the master data, then
 * the load history (2026-11-18, docs/superpowers/specs/2026-11-18-import-load-history-design.md),
 * which only creates closed loads (history.ts) and needs loads at edit.
 */
export const IMPORT_SECTIONS = [...MASTER_SECTIONS, "loads"] as const;
export type ImportSection = (typeof IMPORT_SECTIONS)[number];

export function isMasterSection(v: unknown): v is MasterSection {
  return typeof v === "string" && (MASTER_SECTIONS as readonly string[]).includes(v);
}

export const SECTION_LABELS: Record<ImportSection, string> = {
  trucks: "Trucks",
  trailers: "Trailers",
  drivers: "Drivers",
  customers: "Customers",
  places: "Places",
  loads: "Loads (history)",
};

/** The list page of each section, where the imported records are. */
export const SECTION_PATHS: Record<ImportSection, string> = {
  trucks: "/trucks",
  trailers: "/trailers",
  drivers: "/drivers",
  customers: "/customers",
  places: "/places",
  // The imported loads are delivered or cancelled: the list opens where they are.
  loads: "/loads?tab=delivered",
};

export function isImportSection(v: unknown): v is ImportSection {
  return typeof v === "string" && (IMPORT_SECTIONS as readonly string[]).includes(v);
}

/**
 * The module an import action guards with: `section` itself when it is one,
 * else ActionError("invalid_input") before any guard work (the argument comes
 * from the browser; "admin" or a typo must never reach assertModule, where a
 * platform admin holds "admin").
 */
export function importModule(section: unknown): ImportSection {
  if (!isImportSection(section)) throw new ActionError("invalid_input");
  return section;
}

/** The sections the session may import into its active room: edit on the section's module (loads for the history), in catalogue order. */
export function importSectionsFor(s: Parameters<typeof hasModuleAccess>[0]): ImportSection[] {
  if (!s.organization) return [];
  return IMPORT_SECTIONS.filter((k) => hasModuleAccess(s, k, "edit"));
}

/** The Import screen's two views. */
export const IMPORT_TABS = [
  { key: "upload", label: "Upload", href: "/import" },
  { key: "history", label: "History", href: "/import/runs" },
];
