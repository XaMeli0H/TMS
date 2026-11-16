// The picker searches against a mocked guard and Supabase client: the room
// comes from the session, the query is normalized before it reaches the
// database, a short query never reaches it, and a database error becomes a
// stable ActionError code.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let rpcResult: Result = { data: [], error: null };
let guard: () => Promise<unknown> = async () => ({ userId: "u1", organization: { id: ROOM } });
const assertModule = vi.fn((...args: unknown[]) => {
  void args;
  return guard();
});
const rpc = vi.fn();

vi.mock("@/lib/auth/guards", () => ({ assertModule: (...a: unknown[]) => assertModule(...a) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { searchLoadCustomers, searchLoadPlaces } from "./load-pickers";

beforeEach(() => {
  rpcResult = { data: [], error: null };
  guard = async () => ({ userId: "u1", organization: { id: ROOM } });
  assertModule.mockClear();
  rpc.mockClear();
});

describe("searchLoadCustomers", () => {
  it("refuses without loads: edit", async () => {
    guard = async () => {
      throw new ActionError("forbidden");
    };
    await expect(searchLoadCustomers("tql")).rejects.toMatchObject({ code: "forbidden" });
    expect(assertModule).toHaveBeenCalledWith("loads", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the session's room and the normalized query", async () => {
    rpcResult = { data: [{ id: "c1", name: "100% Freight", mc_number: "411122" }], error: null };
    await expect(searchLoadCustomers(" 100%  fr ")).resolves.toEqual([{ value: "c1", label: "100% Freight", detail: "MC 411122" }]);
    expect(rpc).toHaveBeenCalledWith("search_load_customers", { p_org: ROOM, p_q: "100% fr" });
  });

  it("lists active customers first; a potential or inactive one follows, marked (stream W2's ordering)", async () => {
    rpcResult = {
      data: [
        { id: "c1", name: "Acme", mc_number: null, status: "inactive" },
        { id: "c2", name: "Blue Line", mc_number: null, status: "active" },
        { id: "c3", name: "Cobalt", mc_number: null, status: "prospect" },
        { id: "c4", name: "Delta", mc_number: null },
      ],
      error: null,
    };
    const out = await searchLoadCustomers("freight");
    expect(out.map((o) => o.label)).toEqual(["Blue Line", "Delta", "Acme · inactive", "Cobalt · potential"]);
  });

  it("returns [] for a blank query without calling the database", async () => {
    await expect(searchLoadCustomers("   ")).resolves.toEqual([]);
    await expect(searchLoadCustomers("")).resolves.toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    // The guard still runs first: an outsider learns nothing, not even that a blank query is free.
    expect(assertModule).toHaveBeenCalledTimes(2);
  });

  it("returns [] for a query below the minimum length or a non-string", async () => {
    await expect(searchLoadCustomers(" t ")).resolves.toEqual([]);
    await expect(searchLoadCustomers(42 as unknown as string)).resolves.toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("caps a long query and the number of results", async () => {
    rpcResult = { data: Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, name: `C ${i}`, mc_number: null })), error: null };
    const out = await searchLoadCustomers("x".repeat(500));
    expect(out).toHaveLength(20);
    expect((rpc.mock.calls[0][1] as { p_q: string }).p_q).toHaveLength(60);
  });

  it("turns a database error into ActionError search_failed, without the database text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcResult = { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
    const p = searchLoadCustomers("tql");
    await expect(p).rejects.toBeInstanceOf(ActionError);
    await expect(p).rejects.toMatchObject({ code: "search_failed", digest: "search_failed" });
    log.mockRestore();
  });

  it("maps the function's own refusal (42501) to forbidden", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    await expect(searchLoadCustomers("tql")).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("searchLoadPlaces", () => {
  it("refuses without loads: edit", async () => {
    guard = async () => {
      throw new ActionError("forbidden");
    };
    await expect(searchLoadPlaces("chi")).rejects.toMatchObject({ code: "forbidden" });
    expect(assertModule).toHaveBeenCalledWith("loads", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the session's room and the normalized query; options carry the place, banned marked", async () => {
    const place = { id: "p1", name: "Dock 9", city: "Chicago", state: "IL", zip: "60607", timezone: "America/Chicago", lat: 41.8, lng: -87.6, is_banned: true };
    rpcResult = { data: [place], error: null };
    const out = await searchLoadPlaces("  dock_9 ");
    expect(rpc).toHaveBeenCalledWith("search_load_places", { p_org: ROOM, p_q: "dock_9" });
    expect(out).toEqual([{ value: "p1", label: "Dock 9", detail: "Chicago, IL 60607 · banned", tone: "bad", blocked: "Can't use: banned", data: place }]);
  });

  it("returns [] for a blank query without calling the database", async () => {
    await expect(searchLoadPlaces(" ")).resolves.toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("turns a database error into ActionError search_failed", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    await expect(searchLoadPlaces("chi")).rejects.toMatchObject({ code: "search_failed" });
    log.mockRestore();
  });
});
