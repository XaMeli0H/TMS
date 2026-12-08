// Fleet page: the board has no "Trailers not on a truck" block under it and no Hide/Show trailers button
// (the loose trailers have their own tab). Full height: the board container fills the page.
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const tagRows = vi.hoisted(() => ({ eqs: [] as [string, unknown][] }));
const gridProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/shell/top-bar", () => ({ TopBar: ({ title, action }: { title: string; action?: ReactNode }) => <header>{title}{action}</header> }));
vi.mock("@/components/grid/data-grid", () => ({ DataGrid: (p: { tableKey: string }) => {
    gridProps.last = p as unknown as Record<string, unknown>;
    return <div data-testid="grid">{p.tableKey}</div>;
  } }));
vi.mock("@/components/fleet/manage-tags-dialog", () => ({ ManageTagsDialog: () => <button type="button">Manage tags</button> }));
vi.mock("@/components/fleet/hook-trailer-dialog", () => ({
  HookTrailerDialog: (p: { truckId: string; truckUnit: string; currentTrailerUnit: string | null; closeHref: string }) => (
    <div data-testid="hook-dialog">{`${p.truckId}|${p.truckUnit}|${p.currentTrailerUnit}|${p.closeHref}`}</div>
  ),
}));
vi.mock("@/lib/fleet/hooks", () => ({ openHookForTruck: vi.fn(async () => ({ trailer_unit: "TR-5" })) }));
vi.mock("@/lib/fleet/hook-options", () => ({ listTrailerOptions: vi.fn(async () => []) }));
vi.mock("@/lib/auth/guards", () => ({
  requireModule: vi.fn(async () => ({ organization: { id: "ORG", enabled_modules: ["trucks", "trailers", "drivers"] }, timezone: "America/Chicago", userId: "u1", isPlatformAdmin: false, member: { id: "m1" } })),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/masterdata/run-list", () => ({
  runList: vi.fn(async () => ({ rows: [{ id: "u1", unit_number: "T-1" }], total: 1, page: 1 })),
  tabCounts: vi.fn(async () => ({ all: 1, hidden: 0 })),
}));
vi.mock("@/lib/grid/prefs", async (orig) => ({ ...(await orig<typeof import("@/lib/grid/prefs")>()), loadTablePrefs: vi.fn(async () => null), loadTableSettings: vi.fn(async () => ({ pageSize: 50 })) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "is", "order", "limit"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => {
      tagRows.eqs.push([c, v]);
      return b;
    };
    b.maybeSingle = async () => ({ data: { id: "t9", unit_number: "T-9" }, error: null });
    b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: [{ id: "tg1", name: "Reefer", color: "blue" }], error: null }).then(ok);
    return { from: () => b };
  },
}));

import { openHookForTruck } from "@/lib/fleet/hooks";
import FleetPage from "./page";

const HOOK_TRUCK = "99999999-9999-4999-8999-999999999999";

async function renderPage(params: Record<string, string> = {}) {
  render(await FleetPage({ searchParams: Promise.resolve(params) }));
}

describe("FleetPage", () => {
  it("has no trailers block and no Hide or Show trailers button on the board tab", async () => {
    await renderPage();
    expect(screen.queryByText(/Trailers not on a truck/)).toBeNull();
    expect(screen.queryByRole("button", { name: /(Hide|Show) trailers/ })).toBeNull();
    expect(screen.getByTestId("grid").textContent).toBe("fleet");
  });

  it("reads the live tags of the active room only", async () => {
    tagRows.eqs.length = 0;
    await renderPage();
    expect(tagRows.eqs).toContainEqual(["organization_id", "ORG"]);
  });

  it("offers Manage tags next to Done in edit mode only", async () => {
    await renderPage({ edit: "1" });
    expect(screen.getByRole("link", { name: "Done" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Manage tags" })).toBeTruthy();
  });

  it("while rows are draggable the grid gets the all page size and the rows' unit numbers", async () => {
    await renderPage({ edit: "1" });
    expect(gridProps.last?.pageSize).toBe("all");
    expect(gridProps.last?.sortableRows).toEqual({ roomId: "ORG", labels: { u1: "T-1" } });
  });

  it("opens the hook dialog for ?hook_truck in edit mode, and only then", async () => {
    tagRows.eqs.length = 0;
    await renderPage({ edit: "1", hook_truck: HOOK_TRUCK });
    expect(screen.getByTestId("hook-dialog").textContent).toBe("t9|T-9|TR-5|/fleet?edit=1");
    expect(tagRows.eqs).toContainEqual(["id", HOOK_TRUCK]);
    expect(typeof gridProps.last?.columns).toBe("object");
  });

  it("shows no hook dialog outside edit mode", async () => {
    await renderPage({ hook_truck: HOOK_TRUCK });
    expect(screen.queryByTestId("hook-dialog")).toBeNull();
  });

  // A hand-edited or cut link: the open-hook read would fail on a non-uuid and take the page down.
  it("ignores a ?hook_truck that is not an id: no dialog and no read", async () => {
    tagRows.eqs.length = 0;
    vi.mocked(openHookForTruck).mockClear();
    await renderPage({ edit: "1", hook_truck: "foo" });
    expect(screen.queryByTestId("hook-dialog")).toBeNull();
    expect(tagRows.eqs.map(([, v]) => v)).not.toContain("foo");
    expect(openHookForTruck).not.toHaveBeenCalled();
  });

  it("keeps the saved page size when the rows are not draggable", async () => {
    await renderPage();
    expect(gridProps.last?.pageSize).toBe(50);
    expect(gridProps.last?.sortableRows).toBeUndefined();
  });
});
