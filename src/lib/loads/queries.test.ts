// getLoadDetail's history order (exploratory fix wave, A1-1 addition 1): the
// steps in the order they were recorded, newest first — a step entered after
// the fact stays on top — with the time it happened as the tie-break.
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const STOP_ROWS = [
  { sequence: 1, stop_type: "pickup", place_name: "Acme Chicago", place_lat: 41.8781, place_lng: -87.6298 },
  { sequence: 2, stop_type: "delivery", place_name: "Dock Dallas", place_lat: 32.7767, place_lng: -96.797 },
];
const routeFor = vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => [{ miles: 967.4 }]);
const calls: { table: string; method: string; args: unknown[] }[] = [];

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "limit", "range", "maybeSingle"]) {
    b[m] = (...args: unknown[]) => {
      calls.push({ table, method: m, args });
      return b;
    };
  }
  const data = table === "load_list" ? { id: LOAD } : table === "load_stop_list" ? STOP_ROWS : [];
  b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok);
  return b;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));

vi.mock("./route-server", () => ({ routeFor: (...a: unknown[]) => routeFor(...a) }));
vi.mock("@/lib/maps/apple-token", () => ({ appleMapsConfigured: () => true }));

import { getLoadDetail } from "./queries";

describe("getLoadDetail: the route (0044)", () => {
  it("reads the room's cached legs only: Apple is never asked and nothing is written on view", async () => {
    routeFor.mockClear();
    const detail = await getLoadDetail(ROOM, LOAD);
    expect(routeFor).toHaveBeenCalledTimes(1);
    const [, org, stops, lastDrop, o] = routeFor.mock.calls[0];
    expect(org).toBe(ROOM);
    expect(stops).toEqual([
      { lat: 41.8781, lng: -87.6298, stop_type: "pickup", sequence: 1, name: "Acme Chicago" },
      { lat: 32.7767, lng: -96.797, stop_type: "delivery", sequence: 2, name: "Dock Dallas" },
    ]);
    expect(lastDrop).toBeNull();
    expect(o).toMatchObject({ ask: false, write: false });
    expect(detail?.route).toEqual({ stops, legs: [{ miles: 967.4 }], appleMaps: true });
  });
});

describe("getLoadDetail: the status history order", () => {
  it("reads the room's events newest recorded first, then newest happened, then id", async () => {
    calls.length = 0;
    await getLoadDetail(ROOM, LOAD);
    const ev = calls.filter((c) => c.table === "load_event_list");
    expect(ev.filter((c) => c.method === "order").map((c) => c.args)).toEqual([
      ["recorded_at", { ascending: false }],
      ["occurred_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
    expect(ev.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["organization_id", ROOM], ["load_id", LOAD]]);
  });

  it("Phase 4: reads the room's live documents of the load, newest first, page by page", async () => {
    calls.length = 0;
    const detail = await getLoadDetail(ROOM, LOAD);
    const docs = calls.filter((c) => c.table === "load_document_list");
    expect(docs.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["organization_id", ROOM], ["load_id", LOAD]]);
    expect(docs.filter((c) => c.method === "is").map((c) => c.args)).toEqual([["archived_at", null]]);
    expect(docs.filter((c) => c.method === "order").map((c) => c.args)).toEqual([["created_at", { ascending: false }], ["id", { ascending: false }]]);
    expect(docs.some((c) => c.method === "range")).toBe(true);
    expect(detail?.documents).toEqual([]);
  });

  it("Phase 4 Task 5: reads the room's unrevoked driver link of the load by column name, never token_hash", async () => {
    calls.length = 0;
    const detail = await getLoadDetail(ROOM, LOAD);
    const link = calls.filter((c) => c.table === "load_upload_links");
    expect(link.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([["organization_id", ROOM], ["load_id", LOAD]]);
    expect(link.filter((c) => c.method === "is").map((c) => c.args)).toEqual([["revoked_at", null]]);
    const cols = String(link.find((c) => c.method === "select")?.args[0]);
    expect(cols).not.toContain("token_hash");
    expect(cols).not.toBe("*");
    expect(detail?.uploadLink).toBeNull();
  });
});
