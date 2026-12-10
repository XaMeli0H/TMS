// The fleet CSV: its Tags column comes from fleetColumns, so it appears exactly once.
type Col = { key: string; header: string; csv?: (r: never) => string };
const captured = vi.hoisted(() => ({ columns: [] as Col[] }));

vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({ organization: { id: "ORG" } })) }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/masterdata/export", () => ({
  csvExportResponse: vi.fn(async (o: { columns: Col[] }) => {
    captured.columns = o.columns;
    return new Response("");
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "order", "limit"]) b[m] = () => b;
    b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return { from: () => b };
  },
}));

import { GET } from "./route";

describe("GET /fleet/export", () => {
  it("has exactly one Tags column", async () => {
    await GET(new Request("http://x/fleet/export"));
    expect(captured.columns.filter((c) => c.header === "Tags")).toHaveLength(1);
    expect(captured.columns.filter((c) => c.key === "tags")).toHaveLength(1);
  });

  it("writes a truck's tag names into the Tags column, and nothing for a truck with no tags", async () => {
    await GET(new Request("http://x/fleet/export"));
    const tags = captured.columns.find((c) => c.key === "tags")!;
    const csv = tags.csv as unknown as (r: { tags: { id: string; name: string; color: string }[] }) => string;
    expect(csv({ tags: [{ id: "t1", name: "Reefer", color: "blue" }, { id: "t2", name: "Team", color: "green" }] })).toBe("Reefer, Team");
    expect(csv({ tags: [] })).toBe("");
  });
});
