import type { ReactNode } from "react";
import { requirePlatform } from "@/lib/auth/guards";

/**
 * The platform area (spec 5.3): platform admins only. Anyone else gets the
 * not-found page, so the area does not reveal itself. Each page guards itself
 * again: a layout is not re-rendered on every navigation.
 */
export default async function PlatformLayout({ children }: { children: ReactNode }) {
  await requirePlatform({ page: true });
  return <>{children}</>;
}
