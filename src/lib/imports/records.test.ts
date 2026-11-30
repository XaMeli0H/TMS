import type { SupabaseClient } from "@supabase/supabase-js";
import { PAGE, readRecordStates, readSectionRecords } from "./records";

// The generic reader of Import (room-scope.test.ts, DYNAMIC_ALLOW): every
// query names the section's table, is bound to the session's room and is
// paged in a fixed order.

const ORG = "00000000-0000-4000-8000-00000000000a";
type Call = [string, ...unknown[]];

function recorder(pages: unknown[][]) {
  const queries: { table: string; calls: Call[] }[] = [];
  const from = (table: string) => {
    const q = { table, calls: [] as Call[] };
    queries.push(q);
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "order", "range"]) {
      b[m] = (...a: unknown[]) => {
        q.calls.push([m, ...a]);
        return b;
      };
    }
    b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: pages.shift() ?? [], error: null }).then(ok);
    return b;
  };
  return { supabase: { from } as unknown as SupabaseClient, queries };
}

describe("readSectionRecords", () => {
  it("reads the section's table in the room, page by page, ordered", async () => {
    const full = Array.from({ length: PAGE }, (_, i) => ({ id: `r${i}` }));
    const { supabase, queries } = recorder([full, [{ id: "last" }]]);
    const rows = await readSectionRecords({ supabase, organizationId: ORG }, "trailers");
    expect(rows).toHaveLength(PAGE + 1);
    expect(queries.map((q) => q.table)).toEqual(["trailers", "trailers"]);
    for (const q of queries) expect(q.calls).toContainEqual(["eq", "organization_id", ORG]);
    expect(queries[0].calls.filter((c) => c[0] === "order").map((c) => c[1])).toEqual(["unit_number", "id"]);
    expect(queries[1].calls).toContainEqual(["range", PAGE, 2 * PAGE - 1]);
    const select = queries[0].calls.find((c) => c[0] === "select")![1] as string;
    expect(select.split(", ")).toEqual(expect.arrayContaining(["id", "archived_at", "updated_at", "unit_number", "equipment_type", "status"]));
  });

  it("0032: units are read with the pickers' option columns, so a room's own name reads back", async () => {
    for (const [section, option] of [
      ["trucks", ["ownership_option_id"]],
      ["trailers", ["equipment_type_option_id", "ownership_option_id"]],
    ] as const) {
      const { supabase, queries } = recorder([[]]);
      await readSectionRecords({ supabase, organizationId: ORG }, section);
      const select = (queries[0].calls.find((c) => c[0] === "select")![1] as string).split(", ");
      expect(select).toEqual(expect.arrayContaining(["ownership", "registration_no_expiry", ...option]));
      expect(new Set(select).size).toBe(select.length);
    }
  });

  it("live only for the download", async () => {
    const { supabase, queries } = recorder([[]]);
    await readSectionRecords({ supabase, organizationId: ORG }, "customers", { liveOnly: true });
    expect(queries[0].table).toBe("customers");
    expect(queries[0].calls).toContainEqual(["is", "archived_at", null]);
    expect(queries[0].calls).toContainEqual(["eq", "organization_id", ORG]);
  });
});

describe("readRecordStates", () => {
  it("reads versions of the named records in the room", async () => {
    const { supabase, queries } = recorder([[{ id: "a", updated_at: "t", archived_at: null }]]);
    expect(await readRecordStates({ supabase, organizationId: ORG }, "drivers", ["a"])).toEqual([{ id: "a", updated_at: "t", archived_at: null }]);
    expect(queries[0]).toEqual({
      table: "drivers",
      calls: [
        ["select", "id, updated_at, archived_at"],
        ["eq", "organization_id", ORG],
        ["in", "id", ["a"]],
        ["order", "id"],
      ],
    });
  });
});
