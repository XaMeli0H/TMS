// Module keys of a room (spec 5.3). The SQL check on organizations.enabled_modules
// lists the same keys; change both together.
export const MODULE_KEYS = [
  "loads",
  "dispatch",
  "customers",
  "places",
  "drivers",
  "trucks",
  "trailers",
  "accounting",
  "payroll",
  "safety",
  "maintenance",
  "reports",
  "admin",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export type AccessLevel = "view" | "edit";

/** `organization_members.module_access`: no key means no access. */
export type ModuleAccess = Partial<Record<ModuleKey, AccessLevel>>;
