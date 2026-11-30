// ACC-4: closing an accident needs a note. The action refuses a blank note
// before it writes, maps the database's own refusal (migration 0025,
// accidents_require_closing_note) to the same field error, and audits the note.
// Each query is its own chain in the call log, so the update's filters are
// pinned apart from the read's.
const ROOM = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let updateResult: Result = { data: [{ id: ID }], error: null };
let readResult: Result = { data: { status: "open", updated_at: UPDATED }, error: null };
const updates: unknown[] = [];
const chains: string[][] = [];
const audit = vi.fn();
const redirect = vi.fn();

function builder() {
  let isUpdate = false;
  const calls: string[] = [];
  chains.push(calls);
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "is", "update", "maybeSingle"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "update") {
        isUpdate = true;
        updates.push(a[0]);
      }
      calls.push(`${m}:${a.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(",")}`);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(isUpdate ? updateResult : readResult).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirect(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({ userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["safety"] }, member: { id: "m1" }, timezone: "America/Chicago" }),
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => builder() }) }));

import { closeAccident } from "./safety";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, id: ID, updated_at: UPDATED, returnTo: "/safety/accidents?id=x", ...fields })) f.set(k, v);
  return f;
};

/** The filters of the chain that wrote (eq, neq and is calls), in call order. */
const writeFilters = () => chains.find((c) => c.some((x) => x.startsWith("update:")))!.filter((x) => /^(eq|neq|is):/.test(x));

beforeEach(() => {
  updates.length = 0;
  chains.length = 0;
  audit.mockReset();
  redirect.mockReset();
  updateResult = { data: [{ id: ID }], error: null };
  readResult = { data: { status: "open", updated_at: UPDATED }, error: null };
});

describe("closeAccident (ACC-4)", () => {
  it("refuses a blank note under the field, before any write", async () => {
    const r = await closeAccident({}, form({ closing_note: "   " }));
    expect(r.fieldErrors).toEqual({ closing_note: "closing_note_required" });
    expect(r.values?.closing_note).toBe("   ");
    expect(updates).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("the database's refusal of a close without a note lands on the same field", async () => {
    updateResult = { data: null, error: { code: "23514", message: "closing_note_required" } };
    const r = await closeAccident({}, form({ closing_note: "Claim paid." }));
    expect(r).toMatchObject({ fieldErrors: { closing_note: "closing_note_required" } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("closes with the trimmed note and audits it", async () => {
    await expect(closeAccident({}, form({ closing_note: " Claim paid. " }))).rejects.toThrow("NEXT_REDIRECT");
    expect(updates[0]).toMatchObject({ status: "closed", closing_note: "Claim paid." });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "close", payload: { note: "Claim paid.", from: "open" } }));
  });

  it("closes from any open status and audits where it came from", async () => {
    readResult = { data: { status: "in_repair", updated_at: UPDATED }, error: null };
    await expect(closeAccident({}, form({ closing_note: "Done." }))).rejects.toThrow("NEXT_REDIRECT");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "close", payload: { note: "Done.", from: "in_repair" } }));
    // The update is bound to the room, the row, any status but closed, a live case and the version the card showed;
    // nothing narrows it to Open (the database's row would not match, and the case would read stale_record).
    expect(writeFilters()).toEqual([`eq:organization_id,${ROOM}`, `eq:id,${ID}`, "neq:status,closed", "is:archived_at,null", `eq:updated_at,${UPDATED}`]);
  });

  it("an accident already closed or gone is not_found", async () => {
    readResult = { data: { status: "closed", updated_at: UPDATED }, error: null };
    expect(await closeAccident({}, form({ closing_note: "x" }))).toMatchObject({ error: "not_found" });
    readResult = { data: null, error: null };
    expect(await closeAccident({}, form({ closing_note: "x" }))).toMatchObject({ error: "not_found" });
    expect(updates).toHaveLength(0);
  });
});
