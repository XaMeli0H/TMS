// Zones (0041): /trailers and its CSV export show the Home yard column only to members with
// Places view (the same rights check on both), and filter by the room's live yards.
import type { ReactElement } from "react";
import type { FilterDef } from "@/lib/grid/types";
import { resolveColumns, type ColumnsFor } from "@/lib/masterdata/list";
import type { TrailerListRow } from "@/types/database";

const ROOM = "11111111-1111-4111-8111-111111111111";
const YARD = "aaaaaaaa-0000-4000-8000-000000000001";
let access: Record<string, string> = {};
const exported = vi.fn();

vi.mock("@/lib/auth/guards", () => ({
  requireModule: async () => ({
    isPlatformAdmin: false,
    organization: { id: ROOM, enabled_modules: ["trailers", "places"] },
    member: { is_active: true, is_owner: false, module_access: access },
  }),
}));
vi.mock("@/lib/fleet/queries", () => ({ roomFleetPickOptions: async () => ({ trailerTypes: [], ownership: [], yards: [{ id: YARD, label: "Demo Carrier Yard", archived: false }] }) }));
vi.mock("@/components/masterdata/master-list-page", () => ({ MasterListPage: () => null }));
vi.mock("@/components/trailers/trailer-detail", () => ({ renderTrailerDetail: vi.fn(), renderTrailerForm: vi.fn() }));
vi.mock("@/lib/masterdata/export", () => ({ csvExportResponse: (o: unknown) => (exported(o), new Response("")) }));

import { GET } from "./export/route";
import TrailersPage from "./page";

const keys = (columns: ColumnsFor<TrailerListRow>) => resolveColumns(columns, { today: "2026-11-30", tz: "America/Chicago" }).map((c) => c.key);

/** The page's and the export's columns and filters for a member with `rights`. */
async function both(rights: Record<string, string>) {
  access = rights;
  const page = (await TrailersPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ columns: ColumnsFor<TrailerListRow>; filters: FilterDef[] }>;
  await GET(new Request("http://localhost/trailers/export"));
  const csv = exported.mock.calls.at(-1)![0] as { columns: ColumnsFor<TrailerListRow>; filters: FilterDef[] };
  return { page: page.props, csv };
}

describe("/trailers and its export: Home yard (0041)", () => {
  it("a member with Places view (view is enough) gets the column; the filter lists the room's yards", async () => {
    const { page, csv } = await both({ trailers: "view", places: "view" });
    for (const p of [page, csv]) {
      expect(keys(p.columns)).toContain("home_yard");
      expect(p.filters.find((f) => f.key === "home_yard")).toMatchObject({ options: [{ value: YARD, label: "Demo Carrier Yard" }] });
    }
  });

  it("a member without Places view does not get the column", async () => {
    const { page, csv } = await both({ trailers: "edit" });
    expect(keys(page.columns)).not.toContain("home_yard");
    expect(keys(csv.columns)).not.toContain("home_yard");
  });
});
