// The fleet CSV: its Tags column comes from fleetColumns, so it appears exactly once.
const captured = vi.hoisted(() => ({ columns: [] as { key: string; header: string }[] }));

vi.mock("@/lib/auth/guards", () => ({ requireModule: vi.fn(async () => ({ organization: { id: "ORG" } })) }));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: () => true }));
vi.mock("@/lib/masterdata/export", () => ({
  csvExportResponse: vi.fn(async (o: { columns: { key: string; header: string }[] }) => {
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
});
