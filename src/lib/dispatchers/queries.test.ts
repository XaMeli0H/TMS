import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
import { listDispatcherOptions } from "./queries";

afterEach(() => vi.restoreAllMocks());

it("a failed read says why in the server log, and only that it failed to the page", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST303", message: "JWT expired" } });
  await expect(listDispatcherOptions("room")).rejects.toThrow("dispatcher options failed");
  expect(log).toHaveBeenCalledWith("[dispatchers] options failed:", "PGRST303", "JWT expired");
});
