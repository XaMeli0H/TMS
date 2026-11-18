// The history batches (0031 fix round): 200 rows a call; a deadlock or a statement
// timeout is retried once, then the batch's rows fail with save_failed.
import type { HistoryLoad } from "@/lib/imports/history";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

const { HISTORY_BATCH, writeHistory } = await import("./import-loads");

const loads = (n: number) => Array.from({ length: n }, (_, i) => ({ row: i + 2 }) as HistoryLoad);
const ok = (batch: { row: number }[]) => ({ data: batch.map((l) => ({ row: l.row, load_id: `id-${l.row}`, load_number: "2603-00001" })), error: null });

beforeEach(() => rpc.mockReset());

describe("writeHistory", () => {
  it("sends 200 rows a call", async () => {
    rpc.mockImplementation((_fn: string, args?: { p_rows: { row: number }[] }) => Promise.resolve(ok(args?.p_rows ?? [])));
    const out = await writeHistory("org", "user", "run", loads(450));
    expect(HISTORY_BATCH).toBe(200);
    expect(rpc.mock.calls.filter((c) => c[0] === "import_load_history").map((c) => c[1].p_rows.length)).toEqual([200, 200, 50]);
    expect(out).toHaveLength(450);
  });

  it("retries a batch once after a deadlock or a statement timeout", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: "40P01", message: "deadlock detected" } })
      .mockImplementationOnce((_fn: string, args: { p_rows: { row: number }[] }) => Promise.resolve(ok(args.p_rows)));
    const out = await writeHistory("org", "user", "run", loads(3));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(out.every((w) => "load_id" in w)).toBe(true);
  });

  it("fails the batch's rows after the second timeout; no retry for other errors", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    expect(await writeHistory("org", "user", "run", loads(2))).toEqual([
      { row: 2, error: "save_failed" },
      { row: 3, error: "save_failed" },
    ]);
    expect(rpc).toHaveBeenCalledTimes(2);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "import_run_gone" } });
    expect(await writeHistory("org", "user", "run", loads(1))).toEqual([{ row: 2, error: "import_run_gone" }]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
