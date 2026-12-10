// Fleet tags (0053): the actions behind the trucks edit guard; links are never deleted.
const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "77777777-7777-4777-8777-777777777777";
const TAG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TAG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TAG_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type Result = { data: unknown; error: { code: string; message: string } | null };
const calls: string[] = [];
const inserts: { table: string; row: unknown; options?: unknown }[] = [];
const updates: { table: string; patch: Record<string, unknown>; eqs: Record<string, unknown>; ins: Record<string, unknown> }[] = [];
let deleted = false;
let forbidden = false;
let truckRow: { id: string } | null = { id: TRUCK };
let liveTags: { id: string }[] = [];
let linkRows: { tag_id: string; archived_at: string | null }[] = [];
let insertResult: Result = { data: { id: "NEW" }, error: null };
let updateResult: Result = { data: [{ id: "T" }], error: null };
const audit = vi.fn();
const revalidate = vi.fn();

function builder(table: string) {
  const b: Record<string, unknown> = {};
  const eqs: Record<string, unknown> = {};
  const ins: Record<string, unknown> = {};
  let mode: "read" | "insert" | "update" = "read";
  let patch: Record<string, unknown> = {};
  for (const m of ["select", "is", "single", "maybeSingle"]) b[m] = () => b;
  b.eq = (k: string, v: unknown) => {
    eqs[k] = v;
    return b;
  };
  b.in = (k: string, v: unknown) => {
    ins[k] = v;
    return b;
  };
  b.insert = (row: unknown) => {
    mode = "insert";
    inserts.push({ table, row });
    return b;
  };
  b.upsert = (row: unknown, options: unknown) => {
    mode = "insert";
    inserts.push({ table, row, options });
    return b;
  };
  b.update = (p: Record<string, unknown>) => {
    mode = "update";
    patch = p;
    return b;
  };
  b.delete = () => {
    deleted = true;
    return b;
  };
  b.then = (ok: (r: unknown) => unknown) => {
    let r: Result;
    if (mode === "insert") r = insertResult;
    else if (mode === "update") {
      updates.push({ table, patch, eqs, ins });
      r = updateResult;
    } else if (table === "trucks") r = { data: truckRow, error: null };
    else if (table === "truck_tags") r = { data: liveTags.filter((t) => (ins.id as string[]).includes(t.id)), error: null };
    else r = { data: linkRows, error: null };
    calls.push(`${mode}:${table}`);
    return Promise.resolve(r).then(ok);
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidate(p) }));
vi.mock("@/lib/auth/guards", async () => {
  const { ActionError } = await import("./action-error");
  return {
    assertModule: async () => {
      calls.push("guard");
      if (forbidden) throw new ActionError("forbidden");
      return { userId: "u1", organization: { id: ROOM } };
    },
  };
});
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    calls.push("client");
    return { from: (t: string) => builder(t) };
  },
}));

import { archiveTruckTag, createTruckTag, setTruckTags, updateTruckTag } from "./fleet-tags";

beforeEach(() => {
  calls.length = 0;
  inserts.length = 0;
  updates.length = 0;
  deleted = false;
  forbidden = false;
  truckRow = { id: TRUCK };
  liveTags = [{ id: TAG_A }, { id: TAG_B }];
  linkRows = [];
  insertResult = { data: { id: "NEW" }, error: null };
  updateResult = { data: [{ id: "T" }], error: null };
  audit.mockReset();
  revalidate.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("guard", () => {
  it("runs first: a forbidden user gets forbidden and no client call", async () => {
    forbidden = true;
    await expect(createTruckTag(ROOM, "Hot", "red")).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateTruckTag(ROOM, TAG_A, "Hot", "red")).rejects.toMatchObject({ code: "forbidden" });
    await expect(archiveTruckTag(ROOM, TAG_A)).rejects.toMatchObject({ code: "forbidden" });
    await expect(setTruckTags(ROOM, TRUCK, [])).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).not.toContain("client");
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("createTruckTag", () => {
  it("inserts only the granted columns, audits and revalidates", async () => {
    await expect(createTruckTag(ROOM, "  Hot  ", "red")).resolves.toEqual({ id: "NEW" });
    expect(inserts).toEqual([{ table: "truck_tags", row: { organization_id: ROOM, name: "Hot", color: "red" } }]);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck_tag", entityId: "NEW", action: "create", payload: { name: "Hot", color: "red" } });
    expect(revalidate).toHaveBeenCalledWith("/fleet");
  });

  it("refuses a bad name or colour", async () => {
    await expect(createTruckTag(ROOM, "   ", "red")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createTruckTag(ROOM, "x".repeat(25), "red")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(createTruckTag(ROOM, "Hot", "magenta")).rejects.toMatchObject({ code: "invalid_input" });
    expect(inserts).toEqual([]);
  });

  it("maps 23505 to tag_name_taken and other errors to save_failed", async () => {
    insertResult = { data: null, error: { code: "23505", message: "dup" } };
    await expect(createTruckTag(ROOM, "Hot", "red")).rejects.toMatchObject({ code: "tag_name_taken" });
    insertResult = { data: null, error: { code: "XX000", message: "x" } };
    await expect(createTruckTag(ROOM, "Hot", "red")).rejects.toMatchObject({ code: "save_failed" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("updateTruckTag", () => {
  it("updates, audits and revalidates", async () => {
    await updateTruckTag(ROOM, TAG_A, "Cold", "blue");
    expect(updates[0]).toMatchObject({ table: "truck_tags", patch: { name: "Cold", color: "blue" }, eqs: { id: TAG_A, organization_id: ROOM } });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck_tag", entityId: TAG_A, action: "update", payload: { name: "Cold", color: "blue" } });
  });

  it("maps 23505 to tag_name_taken, zero rows to not_found, bad input to invalid_input", async () => {
    updateResult = { data: null, error: { code: "23505", message: "dup" } };
    await expect(updateTruckTag(ROOM, TAG_A, "Cold", "blue")).rejects.toMatchObject({ code: "tag_name_taken" });
    updateResult = { data: [], error: null };
    await expect(updateTruckTag(ROOM, TAG_A, "Cold", "blue")).rejects.toMatchObject({ code: "not_found" });
    await expect(updateTruckTag(ROOM, "nope", "Cold", "blue")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(updateTruckTag(ROOM, TAG_A, "", "blue")).rejects.toMatchObject({ code: "invalid_input" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("archiveTruckTag", () => {
  it("sets archived_at, audits, and reports zero rows as not_found", async () => {
    await archiveTruckTag(ROOM, TAG_A);
    expect(Object.keys(updates[0].patch)).toEqual(["archived_at"]);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck_tag", entityId: TAG_A, action: "archive", payload: {} });
    updateResult = { data: [], error: null };
    await expect(archiveTruckTag(ROOM, TAG_A)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("setTruckTags", () => {
  it("inserts a new link, revives an archived one, archives an extra one, never deletes", async () => {
    liveTags = [{ id: TAG_A }, { id: TAG_B }, { id: TAG_C }];
    linkRows = [
      { tag_id: TAG_B, archived_at: "2026-12-01T00:00:00Z" },
      { tag_id: TAG_C, archived_at: null },
    ];
    await setTruckTags(ROOM, TRUCK, [TAG_A, TAG_B, TAG_A]);
    // on conflict do nothing: a link another person added a moment ago is skipped, not a failed save.
    expect(inserts).toEqual([
      { table: "truck_tag_links", row: [{ organization_id: ROOM, truck_id: TRUCK, tag_id: TAG_A }], options: { onConflict: "organization_id,truck_id,tag_id", ignoreDuplicates: true } },
    ]);
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ patch: { archived_at: null }, ins: { tag_id: [TAG_B] }, eqs: { organization_id: ROOM, truck_id: TRUCK } });
    expect(Object.keys(updates[1].patch)).toEqual(["archived_at"]);
    expect(updates[1].patch.archived_at).toEqual(expect.any(String));
    expect(updates[1].ins).toEqual({ tag_id: [TAG_C] });
    expect(deleted).toBe(false);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "truck", entityId: TRUCK, action: "tags", payload: { tag_ids: [TAG_A, TAG_B] } });
    expect(revalidate).toHaveBeenCalledWith("/fleet");
  });

  it("refuses a tag that is unknown, archived or of another room (not among the room's live tags)", async () => {
    liveTags = [{ id: TAG_A }];
    await expect(setTruckTags(ROOM, TRUCK, [TAG_A, TAG_B])).rejects.toMatchObject({ code: "invalid_input" });
    expect(inserts).toEqual([]);
    expect(updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses more than 20 tags and malformed ids", async () => {
    const many = Array.from({ length: 21 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
    await expect(setTruckTags(ROOM, TRUCK, many)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(setTruckTags(ROOM, TRUCK, ["nope"])).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses a truck that is not in the room or is archived with not_found", async () => {
    truckRow = null;
    await expect(setTruckTags(ROOM, TRUCK, [TAG_A])).rejects.toMatchObject({ code: "not_found" });
  });

  it("maps a failed link insert to save_failed without an audit entry", async () => {
    insertResult = { data: null, error: { code: "42501", message: "denied" } };
    await expect(setTruckTags(ROOM, TRUCK, [TAG_A])).rejects.toMatchObject({ code: "save_failed" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("saving the same tags again writes nothing and leaves no history entry", async () => {
    liveTags = [{ id: TAG_A }];
    linkRows = [{ tag_id: TAG_A, archived_at: null }];
    await setTruckTags(ROOM, TRUCK, [TAG_A]);
    expect(inserts).toEqual([]);
    expect(updates).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("clears all tags with an empty list without reading tags", async () => {
    linkRows = [{ tag_id: TAG_A, archived_at: null }];
    await setTruckTags(ROOM, TRUCK, []);
    expect(calls).not.toContain("read:truck_tags");
    expect(updates[0].ins).toEqual({ tag_id: [TAG_A] });
  });
});
