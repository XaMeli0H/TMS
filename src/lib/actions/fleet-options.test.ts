// saveFleetListLayout (0045): the room's order and hidden built-in names, behind admin: edit.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OPT = "22222222-2222-4222-8222-222222222222";

const order: string[] = [];
const upserts: unknown[] = [];
const updates: { patch: Record<string, unknown>; eqs: Record<string, unknown> }[] = [];
const inserts: { organization_id: string; kind: string; entry: string; position: number; hidden: boolean }[][] = [];
let existing: { id: string; entry: string }[] = [];
let updateRows = 1;
let returned = 0;
const audit = vi.fn();
let room = ROOM;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    order.push(`guard:${a.join(":")}`);
    return { userId: "u1", organization: { id: room } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      const b: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      let ins: never[] | null = null;
      const eqs: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (k: string, v: unknown) => {
        eqs[k] = v;
        return b;
      };
      b.upsert = (rows: never) => {
        order.push("upsert");
        upserts.push(rows);
        return b;
      };
      b.update = (p: Record<string, unknown>) => {
        patch = p;
        return b;
      };
      b.insert = (rows: never[]) => {
        ins = rows;
        inserts.push(rows);
        order.push("insert");
        return b;
      };
      b.then = (ok: (r: unknown) => unknown) => {
        if (ins) return Promise.resolve({ data: Array.from({ length: returned }, (_, i) => ({ id: String(i) })).slice(0, ins.length), error: null }).then(ok);
        if (patch) {
          updates.push({ patch, eqs });
          return Promise.resolve({ data: Array.from({ length: updateRows }, () => ({ id: "x" })), error: null }).then(ok);
        }
        order.push(`read:${t}`);
        return Promise.resolve({ data: t === "fleet_list_entries" ? existing : [{ id: OPT }], error: null }).then(ok);
      };
      return b;
    },
  }),
}));

import { saveFleetListLayout } from "./fleet-options";

function form(kind: string, entries: string[], hidden: string[] = [], roomId = ROOM) {
  const f = new FormData();
  f.set("room_id", roomId);
  f.set("kind", kind);
  for (const e of entries) f.append("entry", e);
  for (const h of hidden) f.append("hidden", h);
  return f;
}

beforeEach(() => {
  order.length = 0;
  upserts.length = 0;
  updates.length = 0;
  inserts.length = 0;
  existing = [];
  updateRows = 1;
  audit.mockReset();
  room = ROOM;
  returned = 3;
});

describe("saveFleetListLayout", () => {
  it("guards first, inserts new rows at positions 10, 20, 30 without an upsert or delete, and audits", async () => {
    const r = await saveFleetListLayout({}, form("trailer_type", [`option:${OPT}`, "dry_van", "reefer"], ["reefer"]));
    expect(r).toEqual({});
    expect(order[0]).toBe("guard:admin:edit");
    expect(upserts).toHaveLength(0);
    expect(updates).toHaveLength(0);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].map((x) => x.position)).toEqual([10, 20, 30]);
    expect(inserts[0].map((x) => x.hidden)).toEqual([false, false, true]);
    expect(inserts[0].every((x) => x.organization_id === ROOM && x.kind === "trailer_type")).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "fleet_option", action: "reorder", payload: { kind: "trailer_type", order: [`option:${OPT}`, "dry_van", "reefer"], hidden: ["reefer"] } }));
  });

  it("updates existing rows by id with position and hidden only, and inserts the missing ones", async () => {
    existing = [{ id: "row-reefer", entry: "reefer" }];
    returned = 2;
    const r = await saveFleetListLayout({}, form("trailer_type", [`option:${OPT}`, "dry_van", "reefer"], ["reefer"]));
    expect(r).toEqual({});
    expect(upserts).toHaveLength(0);
    expect(updates).toEqual([{ patch: { position: 30, hidden: true }, eqs: { id: "row-reefer", organization_id: ROOM } }]);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].map((x) => x.entry)).toEqual([`option:${OPT}`, "dry_van"]);
  });

  it("reports an update that touched no row as a failed save", async () => {
    existing = [{ id: "row-reefer", entry: "reefer" }];
    updateRows = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveFleetListLayout({}, form("trailer_type", ["reefer"]))).toMatchObject({ error: "save_failed" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses an unknown entry, a hidden option, a duplicate and a foreign option; writes nothing", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    for (const f of [
      form("trailer_type", ["dry_van", "nope"]),
      form("trailer_type", [`option:${OPT}`], [`option:${OPT}`]),
      form("trailer_type", ["dry_van", "dry_van"]),
      form("trailer_type", [`option:${other}`]),
      form("ownership", ["dry_van"]),
      form("bogus", ["owned"]),
    ]) {
      expect(await saveFleetListLayout({}, f)).toMatchObject({ error: "invalid_input" });
    }
    expect(upserts).toHaveLength(0);
    expect(inserts).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("is refused in another room, and reports a short write as a failed save", async () => {
    expect(await saveFleetListLayout({}, form("ownership", ["owned"], [], "99999999-9999-4999-8999-999999999999"))).toMatchObject({ error: "room_changed" });
    expect(upserts).toHaveLength(0);
    returned = 0;
    expect(await saveFleetListLayout({}, form("ownership", ["owned"]))).toMatchObject({ error: "save_failed" });
    expect(audit).not.toHaveBeenCalled();
  });
});
