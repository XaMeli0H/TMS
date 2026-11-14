import { ActionError } from "@/lib/actions/action-error";
import { parseGridState } from "@/lib/grid/url-state";
import { gridSchemaFor, planList } from "@/lib/masterdata/list";
import { LOAD_LIST, loadFilterDefs } from "./list";

const runList = vi.fn();
vi.mock("@/lib/masterdata/run-list", () => ({
  EXPORT_CAP: 10_000,
  runList: (...a: unknown[]) => runList(...a),
}));

const { loadListTotals } = await import("./totals");

const ORG = "00000000-0000-4000-8000-0000000000aa";
const plan = planList(
  LOAD_LIST,
  parseGridState(
    { tab: "all", q: "26" },
    gridSchemaFor(LOAD_LIST, loadFilterDefs({ members: [], customers: [] })),
  ),
);

describe("loadListTotals", () => {
  beforeEach(() => {
    runList.mockReset();
  });

  it("sums the whole plan of the active room in cents and tenths of a mile, without float drift", async () => {
    // 0.1 + 0.2 in floats is 0.30000000000000004; ten rows of 0.1 mi are exactly 1.0 mi here.
    const rows = [
      {
        id: "a",
        linehaul_cents: 650000,
        total_cents: 675000,
        loaded_mi: 2402.1,
      },
      { id: "b", linehaul_cents: 1, total_cents: 2, loaded_mi: null },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `t${i}`,
        linehaul_cents: 0,
        total_cents: 0,
        loaded_mi: 0.1,
      })),
      { id: "c", linehaul_cents: 0, total_cents: 0, loaded_mi: 0.2 },
    ];
    runList.mockResolvedValue({ rows, total: rows.length, page: 1 });
    const t = await loadListTotals(ORG, plan, rows.length);
    expect(t).toEqual({
      count: rows.length,
      sums: { linehaulCents: 650001, totalCents: 675002, loadedMi: 2403.3 },
    });
    expect(runList).toHaveBeenCalledWith(
      ORG,
      { ...plan, select: "id,linehaul_cents,total_cents,loaded_mi" },
      "all",
    );
  });

  it("above the export cap: the count only, without reading the rows", async () => {
    expect(await loadListTotals(ORG, plan, 10_001)).toEqual({
      count: 10_001,
      sums: null,
    });
    expect(runList).not.toHaveBeenCalled();
  });

  it("a list that grew past the cap since the count: the count only", async () => {
    runList.mockImplementation(async () => {
      throw new ActionError("too_many_rows");
    });
    expect(await loadListTotals(ORG, plan, 9_999)).toEqual({
      count: 9_999,
      sums: null,
    });
  });

  it("an empty list needs no read", async () => {
    expect(await loadListTotals(ORG, plan, 0)).toEqual({
      count: 0,
      sums: { linehaulCents: 0, totalCents: 0, loadedMi: 0 },
    });
    expect(runList).not.toHaveBeenCalled();
  });

  it("other failures are not hidden", async () => {
    runList.mockImplementation(async () => {
      throw new Error("list load_list failed");
    });
    await expect(loadListTotals(ORG, plan, 3)).rejects.toThrow(
      "list load_list failed",
    );
  });
});
