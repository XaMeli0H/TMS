// The fixed folders of the Files section. The database states the same list
// and the same module of each (company_folder_module, migration 0048). Pure.
import type { CompanyFolderKey, CompanyFolderModule } from "@/types/database";

/** In the default order. Safety's folders come before Accounting's, always. */
export const FOLDERS = [
  { key: "company_documentation", label: "Company documentation", module: "safety" },
  { key: "accidents", label: "Accidents", module: "safety" },
  { key: "driver_qualification", label: "Drivers qualification files", module: "safety" },
  { key: "hours_of_service", label: "Hours of service", module: "safety" },
  { key: "vehicle_maintenance", label: "Vehicle maintenance record", module: "safety" },
  { key: "drug_alcohol", label: "Drug and alcohol", module: "safety" },
  { key: "ifta", label: "IFTA", module: "safety" },
  { key: "accounting", label: "Accounting", module: "accounting" },
  { key: "factoring", label: "Factoring", module: "accounting" },
] as const satisfies readonly { key: CompanyFolderKey; label: string; module: CompanyFolderModule }[];

const folder = (key: CompanyFolderKey) => FOLDERS.find((f) => f.key === key)!;

export function isFolderKey(v: unknown): v is CompanyFolderKey {
  return typeof v === "string" && FOLDERS.some((f) => f.key === v);
}

export function folderModule(key: CompanyFolderKey): CompanyFolderModule {
  return folder(key).module;
}

export function folderLabel(key: CompanyFolderKey): string {
  return folder(key).label;
}

/** The folders whose module `can` allows, in the default order. */
export function visibleFolders(can: (module: CompanyFolderModule) => boolean): CompanyFolderKey[] {
  return FOLDERS.filter((f) => can(f.module)).map((f) => f.key);
}

/** `keys` in the room's order: Safety's group first, each group by its rows; without a row, the default order. */
export function orderedFolders(keys: readonly CompanyFolderKey[], rows: readonly { folder_key: string; position: number }[]): CompanyFolderKey[] {
  const at = new Map(rows.map((r) => [r.folder_key, r.position]));
  const groups = ["safety", "accounting"].map((m) => FOLDERS.filter((f) => f.module === m));
  return groups.flatMap((group) =>
    group
      .map((f, i) => ({ key: f.key as CompanyFolderKey, position: at.get(f.key) ?? i, i }))
      .sort((a, b) => a.position - b.position || a.i - b.i)
      .map((f) => f.key)
      .filter((k) => keys.includes(k)),
  );
}

/** A move between Safety and Accounting changes who may read the file. */
export function moveChangesReaders(from: CompanyFolderKey, to: CompanyFolderKey): boolean {
  return folderModule(from) !== folderModule(to);
}
