// ACC-4: closing an accident needs a note. The action refuses a blank note
// before it writes, maps the database's own refusal (migration 0025,
// accidents_require_closing_note) to the same field error, and audits the note.
const ROOM = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let updateResult: Result = { data: [{ id: ID }], error: null };
const updates: unknown[] = [];
const audit = vi.fn();
const redirect = vi.fn();

function builder() {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "update"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "update") updates.push(a[0]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(updateResult).then(ok, bad);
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

beforeEach(() => {
  updates.length = 0;
  audit.mockReset();
  redirect.mockReset();
  updateResult = { data: [{ id: ID }], error: null };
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
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "close", payload: { note: "Claim paid." } }));
  });
});
