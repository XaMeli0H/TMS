const rpc = vi.fn(async (): Promise<{ data: unknown; error: { code: string; message: string } | null }> => ({ data: [{ load_id: "a" }], error: null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
import { getLoadProfit } from "./queries";

const session = (modules: string[]) => ({ isPlatformAdmin: true, organization: { id: "room", enabled_modules: modules } }) as never;

beforeEach(() => void rpc.mockClear());

it("asks nothing without both rights, or without loads", async () => {
  expect(await getLoadProfit(session(["reports"]), ["a"])).toBeNull();
  expect(await getLoadProfit(session(["payroll"]), ["a"])).toBeNull();
  expect(await getLoadProfit(session(["reports", "payroll"]), [])).toEqual([]);
  expect(rpc).not.toHaveBeenCalled();
});

it("reads the session room's rows", async () => {
  expect(await getLoadProfit(session(["reports", "payroll"]), ["a"])).toEqual([{ load_id: "a" }]);
  expect(rpc).toHaveBeenCalledWith("load_profit", { p_org: "room", p_load_ids: ["a"] });
});

it("a failed read hides the figure instead of breaking the card", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "boom" } });
  expect(await getLoadProfit(session(["reports", "payroll"]), ["a"])).toBeNull();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
