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

/** One entry of the module catalogue: what the menu and `homePath` know about a module. */
export interface ModuleDef {
  key: ModuleKey;
  label: string;
  group: "operations" | "fleet" | "company" | "backOffice" | "settings";
  /** Landing page; `null` for modules without one (admin lives under /settings). */
  href: string | null;
  icon: string;
  /** False until the module's phase lands; the menu and `homePath` skip unbuilt modules. */
  built: boolean;
}

/** Catalogue in menu order. Every `MODULE_KEYS` entry appears exactly once. */
export const MODULES: readonly ModuleDef[] = [
  { key: "loads", label: "Loads", group: "operations", href: "/loads", icon: "box", built: false },
  { key: "dispatch", label: "Live map", group: "operations", href: "/live", icon: "pin", built: false },
  { key: "drivers", label: "Drivers", group: "fleet", href: "/drivers", icon: "user", built: false },
  { key: "trucks", label: "Trucks", group: "fleet", href: "/trucks", icon: "truck", built: false },
  { key: "trailers", label: "Trailers", group: "fleet", href: "/trailers", icon: "trailer", built: false },
  { key: "customers", label: "Customers", group: "company", href: "/customers", icon: "building", built: false },
  { key: "places", label: "Places", group: "company", href: "/places", icon: "flag", built: false },
  { key: "accounting", label: "Accounting", group: "backOffice", href: "/accounting", icon: "dollar", built: false },
  { key: "payroll", label: "Payroll", group: "backOffice", href: "/payroll", icon: "wallet", built: false },
  { key: "safety", label: "Safety", group: "backOffice", href: "/safety", icon: "shield", built: false },
  { key: "maintenance", label: "Maintenance", group: "backOffice", href: "/maintenance", icon: "wrench", built: false },
  { key: "reports", label: "Reports", group: "backOffice", href: "/reports", icon: "chart", built: false },
  { key: "admin", label: "Settings", group: "settings", href: null, icon: "settings", built: false },
];

/** Modules a new room starts with; `admin` is always on and never listed (same as the SQL default). */
export const DEFAULT_ENABLED_MODULES: ModuleKey[] = MODULE_KEYS.filter((k) => k !== "admin");
