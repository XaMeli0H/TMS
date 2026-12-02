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
// Apple (0044): never called for real; each test sets the answers.
const apple = { suggestions: vi.fn(async (q: string): Promise<unknown[]> => (void q, [])), resolve: vi.fn(async (ref: string): Promise<unknown> => (void ref, null)) };
vi.mock("@/lib/maps/apple-search", () => ({
  SUGGEST_LIMIT: 8,
  SUGGEST_MIN_CHARS: 3,
  addressSuggestions: (q: string) => apple.suggestions(q),
  resolveSuggestion: (ref: string) => apple.resolve(ref),
  isSuggestionRef: (ref: unknown) => typeof ref === "string" && ref.startsWith("/v1/search?") && ref.includes("q="),
}));
const audit = vi.fn(async (...a: unknown[]) => void a);
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => audit(...a) }));
let placesById: unknown[] = [];
vi.mock("@/lib/loads/queries", () => ({ getPlacesById: async (...a: unknown[]) => (void a, placesById) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { placeFromSuggestion, searchLoadCustomers, searchLoadPlaces } from "./load-pickers";

beforeEach(() => {
  rpcResult = { data: [], error: null };
  guard = async () => ({ userId: "u1", organization: { id: ROOM } });
  assertModule.mockClear();
  rpc.mockClear();
  apple.suggestions.mockReset().mockResolvedValue([]);
  apple.resolve.mockReset().mockResolvedValue(null);
  audit.mockClear();
  placesById = [];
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
    expect(out).toEqual([{ value: "p1", label: "Dock 9", detail: "Chicago, IL 60607", tone: "bad", blocked: "Can't use: banned", data: place }]);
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

describe("searchLoadPlaces with Apple suggestions (0044)", () => {
  const place = { id: "p1", name: "Dock 9", city: "Chicago", state: "IL", zip: "60607", timezone: "America/Chicago", lat: 41.8, lng: -87.6, is_banned: false };
  const REF = "/v1/search?q=1200%20W%20Lake%20St";

  it("lists the saved places first, then Apple's: an address by its ref, an area as a refine option", async () => {
    rpcResult = { data: [place], error: null };
    apple.suggestions.mockResolvedValue([
      { kind: "address", label: "1200 W Lake St", detail: "Chicago, IL 60607", ref: REF },
      { kind: "area", label: "Chicago, IL", detail: "", ref: "/v1/search?q=Chicago" },
    ]);
    const out = await searchLoadPlaces("1200 w lake");
    expect(out.map((o) => o.value)).toEqual(["p1", `apple:${REF}`, "apple-area:Chicago, IL"]);
    expect(out[0].group).toBeUndefined();
    expect(out[1]).toMatchObject({ label: "1200 W Lake St", detail: "Chicago, IL 60607", group: "Addresses from Apple Maps" });
    expect(out[2]).toMatchObject({ label: "Chicago, IL", refine: true, group: "Addresses from Apple Maps" });
    expect(apple.suggestions).toHaveBeenCalledWith("1200 w lake");
  });

  it("an Apple failure leaves the saved places only", async () => {
    rpcResult = { data: [place], error: null };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    apple.suggestions.mockRejectedValue(new Error("down"));
    await expect(searchLoadPlaces("dock")).resolves.toEqual([expect.objectContaining({ value: "p1" })]);
    warn.mockRestore();
  });

  it("asks Apple for at most 8 and not below 3 characters", async () => {
    await searchLoadPlaces("ab");
    expect(apple.suggestions).not.toHaveBeenCalled();
    apple.suggestions.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ kind: "address", label: `${i} Main St`, detail: "Joliet, IL", ref: `/v1/search?q=${i}` })));
    expect(await searchLoadPlaces("main")).toHaveLength(8);
  });
});

describe("placeFromSuggestion (decision 362)", () => {
  const REF = "/v1/search?q=1200%20W%20Lake%20St";
  const resolved = { name: null, line1: "1200 W Lake St", city: "Chicago", state: "IL", zip: "60607", lat: 41.8857, lng: -87.6582 };
  const stored = { id: "p9", name: "1200 W Lake St, Chicago, IL", city: "Chicago", state: "IL", zip: "60607", timezone: "America/Chicago", lat: 41.8857, lng: -87.6582, is_banned: false };

  it("guards first: no Apple call and no write without loads edit", async () => {
    guard = async () => {
      throw new ActionError("forbidden");
    };
    await expect(placeFromSuggestion(REF, ROOM)).rejects.toMatchObject({ code: "forbidden" });
    expect(assertModule).toHaveBeenCalledWith("loads", "edit");
    expect(apple.resolve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses when the form's room is no longer the session's", async () => {
    await expect(placeFromSuggestion(REF, "22222222-2222-4222-8222-222222222222")).rejects.toMatchObject({ code: "room_changed" });
    expect(apple.resolve).not.toHaveBeenCalled();
  });

  it("refuses a ref that is not Apple's search path", async () => {
    await expect(placeFromSuggestion("https://evil.example/v1/search?q=x", ROOM)).rejects.toMatchObject({ code: "invalid" });
    expect(apple.resolve).not.toHaveBeenCalled();
  });

  it("a city-only answer (or none) is address_not_found", async () => {
    apple.resolve.mockResolvedValue(null);
    await expect(placeFromSuggestion(REF, ROOM)).rejects.toMatchObject({ code: "address_not_found" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates the place in the session's room with the state's zone, audits it, returns its option", async () => {
    apple.resolve.mockResolvedValue(resolved);
    rpcResult = { data: [{ id: "p9", created: true }], error: null };
    placesById = [stored];
    const out = await placeFromSuggestion(REF, ROOM);
    expect(rpc).toHaveBeenCalledWith("create_place_from_suggestion", {
      p_org: ROOM,
      p_place: { name: "1200 W Lake St, Chicago, IL", address_line1: "1200 W Lake St", city: "Chicago", state: "IL", zip: "60607", lat: 41.8857, lng: -87.6582, timezone: "America/Chicago" },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "place", entityId: "p9", action: "created_from_suggestion" }));
    expect(out).toMatchObject({ value: "p9", label: "1200 W Lake St, Chicago, IL", detail: "Chicago, IL 60607" });
  });

  it("an existing place with the same address is returned without an audit row", async () => {
    apple.resolve.mockResolvedValue({ ...resolved, name: "Lake Street Dock" });
    rpcResult = { data: [{ id: "p9", created: false }], error: null };
    placesById = [stored];
    await expect(placeFromSuggestion(REF, ROOM)).resolves.toMatchObject({ value: "p9" });
    expect(audit).not.toHaveBeenCalled();
  });
});
