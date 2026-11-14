import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { TRUCKS_TABLE } from "@/lib/trucks/model";
import { archiveError, insertRecord, setArchived, updateRecord, type MutationCtx } from "./mutate";

vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));

// Review Focus 5: optimistic locking and the audit trail, against a stubbed client.

type Query = { table: string; op: "select" | "insert" | "update"; values?: Record<string, unknown>; filters: [string, string, unknown][]; returning?: string };
type Result = { data: unknown; error: { code?: string; message: string } | null };

/** A chainable stand-in for the query builder: every query is recorded and answered by `answer`. */
function stubClient(answer: (q: Query) => Result) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const q: Query = { table, op: "select", filters: [] };
    queries.push(q);
    const b = {
      select(cols: string) {
        if (q.op === "select") q.returning = cols;
        else q.returning = cols;
        return b;
      },
      insert(values: Record<string, unknown>) {
        q.op = "insert";
        q.values = values;
        return b;
      },
      update(values: Record<string, unknown>) {
        q.op = "update";
        q.values = values;
        return b;
      },
      eq(c: string, v: unknown) {
        q.filters.push(["eq", c, v]);
        return b;
      },
      is(c: string, v: unknown) {
        q.filters.push(["is", c, v]);
        return b;
      },
      maybeSingle: () => Promise.resolve(answer(q)),
      single: () => Promise.resolve(answer(q)),
      then: (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer(q)).then(ok, bad),
    };
    return b;
  };
  return { supabase: { from } as unknown as SupabaseClient, queries };
}

const ID = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-00000000000a";
const ROW = { id: ID, organization_id: ORG, unit_number: "1041", status: "active", vendor: null, updated_at: "2026-11-14T15:00:00.123456+00:00", archived_at: null };
const ctx = (supabase: SupabaseClient): MutationCtx => ({ supabase, organizationId: ORG });
const audit = vi.mocked(recordAuditEvent);

beforeEach(() => {
  // A block body: a function returned from a hook is run as its teardown.
  audit.mockReset();
});

describe("updateRecord", () => {
  it("refuses a stale update and records nothing", async () => {
    const { supabase, queries } = stubClient(() => ({ data: ROW, error: null }));
    const r = await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, "2026-11-14T14:59:00.123456+00:00", { status: "on_hold" });
    expect(r).toEqual({ ok: false, state: { error: "stale_record" } });
    expect(queries.map((q) => q.op)).toEqual(["select"]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses when the guarded update touches 0 rows", async () => {
    const { supabase, queries } = stubClient((q) => (q.op === "select" ? { data: ROW, error: null } : { data: [], error: null }));
    const r = await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { status: "on_hold" });
    expect(r).toEqual({ ok: false, state: { error: "stale_record" } });
    const upd = queries.find((q) => q.op === "update")!;
    expect(upd.filters).toEqual([
      ["eq", "id", ID],
      ["eq", "organization_id", ORG],
      ["eq", "updated_at", ROW.updated_at],
    ]);
    expect(upd.returning).toBe("id, updated_at");
    expect(queries[0].filters).toEqual([
      ["eq", "id", ID],
      ["eq", "organization_id", ORG],
    ]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("records update with only the changed fields", async () => {
    const { supabase, queries } = stubClient((q) => (q.op === "select" ? { data: ROW, error: null } : { data: [{ id: ID }], error: null }));
    const r = await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { unit_number: "1041", status: "on_hold", vendor: "" });
    expect(r).toEqual({ ok: true, id: ID });
    expect(queries.find((q) => q.op === "update")!.values).toEqual({ status: "on_hold" });
    expect(audit).toHaveBeenCalledWith({
      organizationId: ORG,
      entityType: "truck",
      entityId: ID,
      action: "update",
      payload: { changes: { status: { from: "active", to: "on_hold" } } },
    });
  });

  it("saves nothing and records nothing when nothing changed", async () => {
    const { supabase, queries } = stubClient(() => ({ data: ROW, error: null }));
    expect(await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { status: "active" })).toEqual({ ok: true, id: ID });
    expect(queries).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it("answers not_found for a row RLS does not show", async () => {
    const { supabase } = stubClient(() => ({ data: null, error: null }));
    expect(await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { status: "on_hold" })).toEqual({ ok: false, state: { error: "not_found" } });
  });

  it("maps a duplicate unit number to the field", async () => {
    const { supabase } = stubClient((q) =>
      q.op === "select"
        ? { data: ROW, error: null }
        : { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "trucks_unit_number_active_key"' } },
    );
    expect(await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { unit_number: "1042" })).toEqual({
      ok: false,
      state: { fieldErrors: { unit_number: "duplicate" } },
    });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("insertRecord", () => {
  it("inserts into the session's room and records create", async () => {
    const { supabase, queries } = stubClient(() => ({ data: { id: ID }, error: null }));
    expect(await insertRecord(ctx(supabase), TRUCKS_TABLE, { unit_number: "1041", organization_id: "forged" })).toEqual({ ok: true, id: ID });
    expect(queries[0].values).toEqual({ unit_number: "1041", organization_id: ORG });
    expect(audit).toHaveBeenCalledWith({ organizationId: ORG, entityType: "truck", entityId: ID, action: "create", payload: {} });
  });

  it("maps an unknown database error to save_failed", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase } = stubClient(() => ({ data: null, error: { code: "08006", message: "connection lost" } }));
    expect(await insertRecord(ctx(supabase), TRUCKS_TABLE, { unit_number: "1041" })).toEqual({ ok: false, state: { error: "save_failed" } });
    spy.mockRestore();
  });
});

describe("setArchived", () => {
  it("maps a duplicate on restore to a field error", async () => {
    const archived = { ...ROW, archived_at: "2026-11-01T00:00:00+00:00" };
    const { supabase } = stubClient((q) =>
      q.op === "select"
        ? { data: archived, error: null }
        : { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "trucks_unit_number_active_key"' } },
    );
    expect(await setArchived(ctx(supabase), TRUCKS_TABLE, ID, false)).toEqual({ ok: false, state: { fieldErrors: { unit_number: "duplicate" } } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("archives and records archive", async () => {
    const { supabase, queries } = stubClient((q) => (q.op === "select" ? { data: ROW, error: null } : { data: [{ id: ID }], error: null }));
    expect(await setArchived(ctx(supabase), TRUCKS_TABLE, ID, true)).toEqual({ ok: true, id: ID });
    expect(typeof queries[1].values!.archived_at).toBe("string");
    // The room filter on both the read and the update (the room scanner allow-lists this file).
    expect(queries[0].filters).toEqual([
      ["eq", "id", ID],
      ["eq", "organization_id", ORG],
    ]);
    expect(queries[1].op).toBe("update");
    expect(queries[1].filters).toEqual([
      ["eq", "id", ID],
      ["eq", "organization_id", ORG],
    ]);
    expect(audit).toHaveBeenCalledWith({ organizationId: ORG, entityType: "truck", entityId: ID, action: "archive", payload: {} });
  });

  it("does nothing for a record already in that state", async () => {
    const { supabase, queries } = stubClient(() => ({ data: ROW, error: null }));
    expect(await setArchived(ctx(supabase), TRUCKS_TABLE, ID, false)).toEqual({ ok: true, id: ID });
    expect(queries).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("archiveError", () => {
  it("a duplicate on restore gets its own sentence; otherwise the form or first field code", () => {
    expect(archiveError({ fieldErrors: { unit_number: "duplicate" } }, false).code).toBe("restore_duplicate");
    expect(archiveError({ error: "not_found" }, true).code).toBe("not_found");
    expect(archiveError({ fieldErrors: { vin: "invalid" } }, true).code).toBe("invalid");
  });
});

describe("a failed audit after a successful write (R4)", () => {
  const NEW_AT = "2026-11-14T15:05:00.000001+00:00";
  beforeEach(() => {
    audit.mockImplementation(async () => {
      throw new ActionError("audit_failed");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.mocked(console.error).mockRestore());

  it("update: says it was saved, and carries the new updated_at so Save again is not a conflict", async () => {
    const { supabase } = stubClient((q) => (q.op === "select" ? { data: ROW, error: null } : { data: [{ id: ID, updated_at: NEW_AT }], error: null }));
    expect(await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, ROW.updated_at, { status: "on_hold" })).toEqual({
      ok: false,
      state: { error: "audit_failed", saved: { id: ID, updatedAt: NEW_AT } },
    });
  });

  it("insert: says it was saved, and turns the form into an edit of the new row", async () => {
    const { supabase } = stubClient(() => ({ data: { id: ID, updated_at: NEW_AT }, error: null }));
    expect(await insertRecord(ctx(supabase), TRUCKS_TABLE, { unit_number: "1041" })).toEqual({
      ok: false,
      state: { error: "audit_failed", saved: { id: ID, updatedAt: NEW_AT } },
    });
  });

  it("pressing Save again with the new updated_at and no changes succeeds", async () => {
    const { supabase } = stubClient(() => ({ data: { ...ROW, status: "on_hold", updated_at: NEW_AT }, error: null }));
    expect(await updateRecord(ctx(supabase), TRUCKS_TABLE, ID, NEW_AT, { status: "on_hold" })).toEqual({ ok: true, id: ID });
  });
});
