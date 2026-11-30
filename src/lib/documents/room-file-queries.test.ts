// The Files section's read (listRoomFiles): for each owner type, the live files
// of that owner only, in the session's room, newest first with the id as the
// tie-break, read a page at a time. Each request is its own chain, logged apart.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OWNER = "55555555-5555-4555-8555-555555555555";

type Call = { method: string; args: unknown[] };
const chains: { table: string; calls: Call[] }[] = [];
/** Rows the n-th request answers; undefined (or past the list): as many as it asked for, a full page. */
let answers: (number | undefined)[] = [];

function builder(table: string) {
  const calls: Call[] = [];
  const n = chains.length;
  chains.push({ table, calls });
  let asked = 0;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "range"]) {
    b[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      if (m === "range") asked = (args[1] as number) - (args[0] as number) + 1;
      return b;
    };
  }
  b.then = (ok: (r: unknown) => unknown) => {
    const rows = Array.from({ length: answers[n] ?? asked }, (_, i) => ({ id: `${n}-${i}` }));
    return Promise.resolve({ data: rows, error: null }).then(ok);
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));

import { listRoomFiles } from "./room-file-queries";

beforeEach(() => {
  chains.length = 0;
  answers = [];
});

const args = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => c.args);

describe("listRoomFiles", () => {
  it.each([
    ["truck", [["truck_id", OWNER]]],
    ["trailer", [["trailer_id", OWNER]]],
    ["accident", [["accident_id", OWNER]]],
    // The company is the room itself: no owner column, its files are the room's company files.
    ["company", []],
  ] as const)("%s: the owner's live files in the room, newest first, read in pages", async (type, ownerFilter) => {
    // The first page comes back full, so the next one is read; its short answer ends the list.
    answers = [undefined, 2];
    const rows = await listRoomFiles(ROOM, { type, id: type === "company" ? ROOM : OWNER });

    expect(chains.map((c) => c.table)).toEqual(["room_file_list", "room_file_list"]);
    const [first, second] = chains.map((c) => c.calls);
    const [from, to] = args(first, "range")[0] as [number, number];
    expect(from).toBe(0);
    expect(args(second, "range")).toEqual([[to + 1, 2 * to + 1]]);
    expect(rows).toHaveLength(to + 1 + 2);

    for (const calls of [first, second]) {
      expect(args(calls, "eq")).toEqual([["organization_id", ROOM], ["owner_type", type], ...ownerFilter]);
      expect(args(calls, "is")).toEqual([["archived_at", null]]);
      expect(args(calls, "order")).toEqual([["created_at", { ascending: false }], ["id", { ascending: false }]]);
    }
  });

  it("a first page shorter than asked is the whole list: one request", async () => {
    answers = [3];
    expect(await listRoomFiles(ROOM, { type: "truck", id: OWNER })).toHaveLength(3);
    expect(chains).toHaveLength(1);
  });
});
