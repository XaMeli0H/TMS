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
  /**
   * For a right that exists and is used before its module has a page of its own: what it
   * covers today, in a few words ("Billing status on loads"). The platform's room form and
   * the rights matrix show it; the menu and `homePath` still go by `built` and `href`.
   */
  summary?: string;
}

/** Catalogue in menu order. Every `MODULE_KEYS` entry appears exactly once. */
export const MODULES: readonly ModuleDef[] = [
  { key: "loads", label: "Loads", group: "operations", href: "/loads", icon: "box", built: true },
  { key: "dispatch", label: "Live map", group: "operations", href: "/live", icon: "pin", built: true },
  { key: "drivers", label: "Drivers", group: "fleet", href: "/drivers", icon: "user", built: true },
  { key: "trucks", label: "Trucks", group: "fleet", href: "/trucks", icon: "truck", built: true },
  { key: "trailers", label: "Trailers", group: "fleet", href: "/trailers", icon: "trailer", built: true },
  { key: "customers", label: "Customers", group: "company", href: "/customers", icon: "building", built: true },
  { key: "places", label: "Places", group: "company", href: "/places", icon: "flag", built: true },
  // Phase 5: the Accounting screen (invoices and payments); its edit right also moves the billing status on delivered loads.
  { key: "accounting", label: "Accounting", group: "backOffice", href: "/accounting", icon: "dollar", built: true },
  // ── Payroll (Phase 10): weekly driver settlements, the Pay section of the driver card ──
  { key: "payroll", label: "Payroll", group: "backOffice", href: "/payroll", icon: "wallet", built: true },
  // Phase 7 (Safety): expirations of every dated paper, compliance items and the accident log.
  { key: "safety", label: "Safety", group: "backOffice", href: "/safety", icon: "shield", built: true },
  // ── Maintenance (Phase 8): the Maintenance screen (repair orders of trucks and trailers) ──
  { key: "maintenance", label: "Maintenance", group: "backOffice", href: "/maintenance", icon: "wrench", built: true },
  // Phase 6: the Reports screen (delivered loads of a period: indicators, trend, breakdowns).
  { key: "reports", label: "Reports", group: "backOffice", href: "/reports", icon: "chart", built: true },
  { key: "admin", label: "Settings", group: "settings", href: null, icon: "settings", built: false },
];

/** Labels of the switchable modules that do nothing yet: not built and no right in use ("Payroll", …). */
export function unbuiltModuleLabels(modules: readonly ModuleDef[] = MODULES): string[] {
  return modules.filter((m) => !m.built && !m.summary && m.key !== "admin").map((m) => m.label);
}

/** The hint of the `admin` row of the rights matrix (decision 10). */
export const ADMIN_RIGHTS_HINT = "Edit gives full access to every module.";

/**
 * The rights matrix's note on a module's row: what Settings covers, what a
 * right without its own page covers ("Billing status on loads"), and whether
 * the room has switched the module off.
 */
export function rightsHint(m: ModuleDef, enabled: readonly string[]): string | undefined {
  // Decision 10: the row is "Settings and team" (rightsLabel), and Edit on it is full access.
  if (m.key === "admin") return ADMIN_RIGHTS_HINT;
  const off = !enabled.includes(m.key);
  if (m.summary) return off ? `${m.summary} · off for this company` : m.summary;
  return off ? "Off for this company" : undefined;
}

/** Modules a new room starts with; `admin` is always on and never listed (same as the SQL default). */
export const DEFAULT_ENABLED_MODULES: ModuleKey[] = MODULE_KEYS.filter((k) => k !== "admin");
