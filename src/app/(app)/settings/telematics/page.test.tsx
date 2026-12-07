// Polish A, item 2: the Trucks section's error boundary is keyed by the
// connection's version (its updated_at), so a save or a sync that re-renders
// the page gives a failed section a fresh try. Its props carry no secret.
import { isValidElement, Suspense, type ReactElement, type ReactNode } from "react";
import type { TelematicsConnection } from "@/types/database";

vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({ organization: { id: "org-1" }, timezone: "America/Chicago", displayTimezone: "America/Chicago" })) }));
const access = vi.hoisted(() => ({ denied: [] as string[] }));
vi.mock("@/lib/auth/session", () => ({ hasModuleAccess: (_s: unknown, module: string, level: string) => !access.denied.includes(`${module}:${level}`) }));
vi.mock("@/lib/telematics/queries", () => ({ getTelematicsSettings: vi.fn() }));
vi.mock("@/components/telematics/connection-form", () => ({ ConnectionForm: () => null }));
vi.mock("@/components/telematics/test-result", () => ({ TestResult: () => null }));
vi.mock("@/components/telematics/sync-status", () => ({ SyncStatus: () => null }));
vi.mock("@/components/telematics/trucks-section", () => ({ TrucksSection: () => null }));
vi.mock("@/components/telematics/trailers-section", () => ({ TrailersSection: () => null }));

import { DetailSection } from "@/components/masterdata/detail-blocks";
import { AddedTrucksNotice } from "@/components/telematics/fleet-import";
import { TrailersBoundary } from "@/components/telematics/trailers-boundary";
import { TrucksBoundary } from "@/components/telematics/trucks-boundary";
import { TrailersSection } from "@/components/telematics/trailers-section";
import { TrucksSection } from "@/components/telematics/trucks-section";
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
    auto_import: false,
    auto_import_checked_at: null,
    auto_import_added: null,
    auto_import_error_code: null,
    video_library_url: null,
    created_at: "2026-11-14T10:00:00Z",
    updated_at: updatedAt,
  };
}

function findBoundary(node: ReactNode, type: unknown = TrucksBoundary): ReactElement | null {
  if (!isValidElement(node)) {
    if (Array.isArray(node)) for (const n of node) {
      const f = findBoundary(n, type);
      if (f) return f;
    }
    return null;
  }
  if (node.type === type) return node;
  return findBoundary((node.props as { children?: ReactNode }).children, type);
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

describe("TelematicsPage: add trucks from the provider", () => {
  async function section(): Promise<{ canAddTrucks?: boolean; canEdit: boolean }> {
    vi.mocked(getTelematicsSettings).mockResolvedValueOnce({ connection: connection("2026-11-14T10:00:00Z"), hasToken: true });
    const tree = await TelematicsPage();
    // The result notice sits above the boundary, so the remount after an add keeps it.
    const notice = findBoundary(tree, AddedTrucksNotice);
    expect(notice && findBoundary((notice.props as { children: ReactNode }).children)).toBeTruthy();
    const el = findBoundary(tree, TrucksSection);
    if (!el) throw new Error("no TrucksSection");
    return el.props as { canAddTrucks?: boolean; canEdit: boolean };
  }

  afterEach(() => {
    access.denied = [];
  });

  it("is offered with admin: edit and trucks: edit", async () => {
    expect(await section()).toMatchObject({ canEdit: true, canAddTrucks: true });
  });

  it("is not offered without trucks: edit, nor to an admin viewer", async () => {
    access.denied = ["trucks:edit"];
    expect(await section()).toMatchObject({ canEdit: true, canAddTrucks: false });
    access.denied = ["admin:edit"];
    expect(await section()).toMatchObject({ canEdit: false, canAddTrucks: false });
  });
});

/** The elements from the tree's root down to the first element of `type`, both included; null without one. */
function pathTo(node: ReactNode, type: unknown, above: ReactElement[] = []): ReactElement[] | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const p = pathTo(n, type, above);
      if (p) return p;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const here = [...above, node];
  if (node.type === type) return here;
  return pathTo((node.props as { children?: ReactNode }).children, type, here);
}

/** The titles of the page's sections, in page order. */
function sectionTitles(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(sectionTitles);
  if (!isValidElement(node)) return [];
  const props = node.props as { title?: string; children?: ReactNode };
  return [...(node.type === DetailSection ? [String(props.title)] : []), ...sectionTitles(props.children)];
}

describe("TelematicsPage: the Trailers block", () => {
  it("comes right after the Trucks block, for the session's room, in a boundary and a Suspense of its own", async () => {
    vi.mocked(getTelematicsSettings).mockResolvedValueOnce({ connection: connection("2026-11-14T10:00:00Z"), hasToken: true });
    const tree = await TelematicsPage();
    expect(sectionTitles(tree)).toEqual(["Connection", "Test", "Status", "Trucks", "Trailers"]);
    const trailers = pathTo(tree, TrailersSection);
    const trucks = pathTo(tree, TrucksSection);
    if (!trailers || !trucks) throw new Error("a section is missing");
    const blockOf = (path: ReactElement[]) => ([...path].reverse().find((e) => e.type === DetailSection)?.props as { title: string } | undefined)?.title;
    expect(blockOf(trucks)).toBe("Trucks");
    expect(blockOf(trailers)).toBe("Trailers");
    // Its own boundary (the trailer list's sentence), keyed like the trucks' one, then its own Suspense; the trucks' boundary is not around it.
    expect(trailers.slice(-3).map((e) => e.type)).toEqual([TrailersBoundary, Suspense, TrailersSection]);
    expect(trailers.at(-3)!.key).toBe("trailers-2026-11-14T10:00:00Z");
    expect(trailers.map((e) => e.type)).not.toContain(TrucksBoundary);
    expect(trucks.map((e) => e.type)).not.toContain(TrailersBoundary);
    expect(trailers.at(-1)!.props).toMatchObject({ organizationId: "org-1", enabled: true, canEdit: true });
  });
});
