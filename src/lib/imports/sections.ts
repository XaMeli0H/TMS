// The sections of Import (Phase 12): which master-data modules can be
// imported, and who may import what. Pure: the menu, the page and the actions
// import it. Each section is the module of the same name: importing trucks
// needs trucks at edit, and so on (the design: "право на раздел — edit
// соответствующего модуля").
import { ActionError } from "@/lib/actions/action-error";
import { hasModuleAccess } from "@/lib/auth/module-access";

export const IMPORT_SECTIONS = ["trucks", "trailers", "drivers", "customers", "places"] as const;
export type ImportSection = (typeof IMPORT_SECTIONS)[number];

export const SECTION_LABELS: Record<ImportSection, string> = {
  trucks: "Trucks",
  trailers: "Trailers",
  drivers: "Drivers",
  customers: "Customers",
  places: "Places",
};

/** The list page of each section, where the imported records are. */
export const SECTION_PATHS: Record<ImportSection, string> = {
  trucks: "/trucks",
  trailers: "/trailers",
  drivers: "/drivers",
  customers: "/customers",
  places: "/places",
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

/** The sections the session may import into its active room: edit on the section's module, in catalogue order. */
export function importSectionsFor(s: Parameters<typeof hasModuleAccess>[0]): ImportSection[] {
  if (!s.organization) return [];
  return IMPORT_SECTIONS.filter((k) => hasModuleAccess(s, k, "edit"));
}

/** The Import screen's two views. */
export const IMPORT_TABS = [
  { key: "upload", label: "Upload", href: "/import" },
  { key: "history", label: "History", href: "/import/runs" },
];
