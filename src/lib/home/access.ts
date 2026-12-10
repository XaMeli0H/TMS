// Who gets the home screen "What needs attention today": the menu item and the
// page after sign-in. Pure and small on purpose: the menu and homePath import
// it, also from client components.
import type { ModuleKey } from "@/lib/rights/modules";

/** May the person view `module` in the active room? */
export type Can = (module: ModuleKey) => boolean;

export const HOME_HREF = "/home";

/** The modules whose people have groups on the home screen. Dispatch alone has none: its one group also needs Loads. */
export const ATTENTION_MODULES: readonly ModuleKey[] = [
  "loads",
  "accounting",
  "safety",
  "maintenance",
];

export const hasAttention = (can: Can): boolean =>
  ATTENTION_MODULES.some((m) => can(m));
