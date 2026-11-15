// Polish A, item 2: the Trucks section's error boundary is keyed by the
// connection's version (its updated_at), so a save or a sync that re-renders
// the page gives a failed section a fresh try. Its props carry no secret.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { TelematicsConnection } from "@/types/database";

vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({ organization: { id: "org-1" }, timezone: "America/Chicago" })) }));
vi.mock("@/lib/auth/session", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/telematics/queries", () => ({ getTelematicsSettings: vi.fn() }));
vi.mock("@/components/telematics/connection-form", () => ({ ConnectionForm: () => null }));
vi.mock("@/components/telematics/test-result", () => ({ TestResult: () => null }));
vi.mock("@/components/telematics/sync-status", () => ({ SyncStatus: () => null }));
vi.mock("@/components/telematics/trucks-section", () => ({ TrucksSection: () => null }));

import { TrucksBoundary } from "@/components/telematics/trucks-boundary";
import { getTelematicsSettings } from "@/lib/telematics/queries";
import TelematicsPage from "./page";

function connection(updatedAt: string): TelematicsConnection {
  return {
    id: "c1",
    organization_id: "org-1",
    provider: "samsara",
    config: {},
    is_enabled: true,
    last_sync_at: null,
    last_attempt_at: null,
    last_error: null,
    last_error_code: null,
    capabilities: null,
    created_at: "2026-11-14T10:00:00Z",
    updated_at: updatedAt,
  };
}

function findBoundary(node: ReactNode): ReactElement | null {
  if (!isValidElement(node)) {
    if (Array.isArray(node)) for (const n of node) {
      const f = findBoundary(n);
      if (f) return f;
    }
    return null;
  }
  if (node.type === TrucksBoundary) return node;
  return findBoundary((node.props as { children?: ReactNode }).children);
}

async function boundary(updatedAt: string | null): Promise<ReactElement> {
  vi.mocked(getTelematicsSettings).mockResolvedValueOnce({ connection: updatedAt ? connection(updatedAt) : null, hasToken: true });
  const b = findBoundary(await TelematicsPage());
  if (!b) throw new Error("no TrucksBoundary");
  return b;
}

describe("TelematicsPage: the Trucks boundary", () => {
  it("is keyed by the connection's updated_at, so a new version remounts it", async () => {
    const a = await boundary("2026-11-14T10:00:00.000001+00:00");
    const b = await boundary("2026-11-14T10:05:00.000001+00:00");
    expect(a.key).toBe("2026-11-14T10:00:00.000001+00:00");
    expect(b.key).toBe("2026-11-14T10:05:00.000001+00:00");
    const none = await boundary(null);
    expect(none.key).not.toBeNull();
    expect(none.key).not.toBe(a.key);
  });

  it("gets no prop but its children", async () => {
    const b = await boundary("2026-11-14T10:00:00Z");
    expect(Object.keys(b.props as object)).toEqual(["children"]);
  });
});
