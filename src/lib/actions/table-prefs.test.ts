// saveTableSettings (spec 2026-12-01, B3): a personal setting, merged into the row's settings.
const session = vi.hoisted(() => ({ current: null as null | { userId: string; organization: { id: string } | null } }));
const db = vi.hoisted(() => ({ row: null as null | { settings: Record<string, unknown> }, updates: [] as unknown[], inserts: [] as unknown[] }));

vi.mock("@/lib/auth/guards", () => ({
  requireSession: async () => {
    if (!session.current) throw new Error("unauthenticated");
    return session.current;
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session.current }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const chain = {
        _op: "select" as string,
        _val: null as unknown,
        select() {
          return chain;
        },
        update(v: unknown) {
          chain._op = "update";
          chain._val = v;
          return chain;
        },
        insert(v: unknown) {
          db.inserts.push(v);
          db.row = { settings: (v as { settings: Record<string, unknown> }).settings };
          return Promise.resolve({ error: null });
        },
        match() {
          return chain;
        },
        eq() {
          return chain;
        },
        maybeSingle() {
          return Promise.resolve({ data: db.row, error: null });
        },
        then(resolve: (r: unknown) => void) {
          if (chain._op === "update") {
            db.updates.push(chain._val);
            if (!db.row) return resolve({ data: [], error: null });
            db.row = { settings: (chain._val as { settings: Record<string, unknown> }).settings };
            return resolve({ data: [{ id: "p1" }], error: null });
          }
          return resolve({ data: db.row ? [db.row] : [], error: null });
        },
      };
      return chain;
    },
  }),
}));

import { saveTableSettings } from "./table-prefs";

beforeEach(() => {
  session.current = { userId: "u1", organization: { id: "o1" } };
  db.row = null;
  db.updates = [];
  db.inserts = [];
});

describe("saveTableSettings", () => {
  it("refuses without a session", async () => {
    session.current = null;
    await expect(saveTableSettings("trucks", { pageSize: 100 })).rejects.toThrow("unauthenticated");
  });

  it("merges the patch into the stored settings", async () => {
    db.row = { settings: { pageSize: 25 } };
    expect(await saveTableSettings("trucks", { pageSize: 100 })).toEqual({ ok: true });
    expect(db.updates.at(-1)).toEqual({ settings: { pageSize: 100, collapsed: [] } });
  });

  it("inserts a row with empty columns when there is none", async () => {
    expect(await saveTableSettings("fleet", { pageSize: 100 })).toEqual({ ok: true });
    expect(db.inserts[0]).toMatchObject({ user_id: "u1", organization_id: "o1", table_key: "fleet", columns: [], settings: { pageSize: 100, collapsed: [] } });
  });

  it("refuses a bad table key or page size", async () => {
    await expect(saveTableSettings("Bad Key", { pageSize: 100 })).rejects.toThrow();
    await expect(saveTableSettings("trucks", { pageSize: 7 as unknown as 50 })).rejects.toThrow();
  });

  it("saves a collapsed list and keeps the page size", async () => {
    db.row = { settings: { pageSize: 100 } };
    expect(await saveTableSettings("card-truck", { collapsed: ["details"] })).toEqual({ ok: true });
    expect(db.updates.at(-1)).toEqual({ settings: { pageSize: 100, collapsed: ["details"] } });
  });

  it("refuses a 51-element or non-string collapsed list", async () => {
    await expect(saveTableSettings("card-truck", { collapsed: Array.from({ length: 51 }, (_, i) => `k${i}`) })).rejects.toThrow("invalid_input");
    await expect(saveTableSettings("card-truck", { collapsed: [1] as unknown as string[] })).rejects.toThrow("invalid_input");
    await expect(saveTableSettings("card-truck", { collapsed: "x" as unknown as string[] })).rejects.toThrow("invalid_input");
  });
});
