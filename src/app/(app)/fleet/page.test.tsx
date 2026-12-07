// Fleet page: the board has no "Trailers not on a truck" block under it and no Hide/Show trailers button
// (the loose trailers have their own tab). Full height: the board container fills the page.
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const tagRows = vi.hoisted(() => ({ eqs: [] as [string, unknown][] }));

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/shell/top-bar", () => ({ TopBar: ({ title, action }: { title: string; action?: ReactNode }) => <header>{title}{action}</header> }));
vi.mock("@/components/grid/data-grid", () => ({ DataGrid: ({ tableKey }: { tableKey: string }) => <div data-testid="grid">{tableKey}</div> }));
vi.mock("@/components/fleet/manage-tags-dialog", () => ({ ManageTagsDialog: () => <button type="button">Manage tags</button> }));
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
    b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: [{ id: "tg1", name: "Reefer", color: "blue" }], error: null }).then(ok);
    return { from: () => b };
  },
}));

import FleetPage from "./page";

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
});
