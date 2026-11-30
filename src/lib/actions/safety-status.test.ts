// Accident case status: the four open statuses are set here; closing goes through
// closeAccident. The live row is read in the room, the update is guarded by the
// raw updated_at (a second editor gets stale_record), and the audit carries from/to.
const ROOM = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let readResult: Result = { data: { status: "open", updated_at: UPDATED }, error: null };
let updateResult: Result = { data: [{ id: ID }], error: null };
const updates: unknown[] = [];
const chains: string[][] = [];
const audit = vi.fn();
const redirect = vi.fn();
let roomIsChanged = false;
let guardFails = false;
const formReads = vi.fn();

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
      calls.push(`${m}:${a.join(",")}`);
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
  assertModule: async () => {
    if (guardFails) throw new Error("forbidden");
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["safety"] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
vi.mock("@/lib/auth/room", async (orig) => ({ ...(await orig<object>()), roomChanged: () => roomIsChanged }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => builder() }) }));

import { setAccidentStatus } from "./safety";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, id: ID, updated_at: UPDATED, status: "waiting_insurance", returnTo: "/safety/accidents?id=x", ...fields })) f.set(k, v);
  const get = f.get.bind(f);
  f.get = (k: string) => (formReads(k), get(k));
  return f;
};

beforeEach(() => {
  updates.length = 0;
  chains.length = 0;
  audit.mockReset();
  redirect.mockReset();
  formReads.mockReset();
  roomIsChanged = false;
  guardFails = false;
  readResult = { data: { status: "open", updated_at: UPDATED }, error: null };
  updateResult = { data: [{ id: ID }], error: null };
});

describe("setAccidentStatus", () => {
  it("a refused guard throws before the form is read", async () => {
    guardFails = true;
    await expect(setAccidentStatus({}, form({}))).rejects.toThrow("forbidden");
    expect(formReads).not.toHaveBeenCalled();
  });

  it("a changed room answers room_changed", async () => {
    roomIsChanged = true;
    expect(await setAccidentStatus({}, form({}))).toEqual({ error: "room_changed" });
    expect(updates).toHaveLength(0);
  });

  it("closed is not a choice here", async () => {
    const r = await setAccidentStatus({}, form({ status: "closed" }));
    expect(r.fieldErrors).toEqual({ status: "invalid_choice" });
    expect(r.values?.status).toBe("closed");
    expect(updates).toHaveLength(0);
  });

  it("a bad id or a missing updated_at is invalid_input", async () => {
    expect(await setAccidentStatus({}, form({ id: "nope" }))).toMatchObject({ error: "invalid_input" });
    expect(await setAccidentStatus({}, form({ updated_at: "" }))).toMatchObject({ error: "invalid_input" });
  });

  it("a missing, archived or closed accident is not_found", async () => {
    readResult = { data: null, error: null };
    expect(await setAccidentStatus({}, form({}))).toMatchObject({ error: "not_found" });
    readResult = { data: { status: "closed", updated_at: UPDATED }, error: null };
    expect(await setAccidentStatus({}, form({}))).toMatchObject({ error: "not_found" });
    expect(updates).toHaveLength(0);
  });

  it("the read is room-bound and live-only", async () => {
    await expect(setAccidentStatus({}, form({}))).rejects.toThrow("NEXT_REDIRECT");
    const read = chains.find((c) => c.includes("maybeSingle:"))!;
    expect(read).toContain(`eq:organization_id,${ROOM}`);
    expect(read).toContain(`eq:id,${ID}`);
    expect(read).toContain("is:archived_at,");
  });

  it("a stale updated_at (no row updated) is stale_record and keeps the values", async () => {
    updateResult = { data: [], error: null };
    const r = await setAccidentStatus({}, form({}));
    expect(r).toMatchObject({ error: "stale_record", values: { status: "waiting_insurance" } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("writes once with the guarded update and audits from and to", async () => {
    await expect(setAccidentStatus({}, form({}))).rejects.toThrow("NEXT_REDIRECT");
    expect(updates).toEqual([{ status: "waiting_insurance" }]);
    const write = chains.find((c) => c.some((x) => x.startsWith("update:")))!;
    for (const x of [`eq:organization_id,${ROOM}`, `eq:id,${ID}`, "neq:status,closed", "is:archived_at,", `eq:updated_at,${UPDATED}`]) expect(write).toContain(x);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "accident", entityId: ID, action: "status", payload: { from: "open", to: "waiting_insurance" } });
    expect(redirect).toHaveBeenCalledWith("/safety/accidents?id=x");
  });

  it("the same status writes nothing and audits nothing", async () => {
    readResult = { data: { status: "waiting_insurance", updated_at: UPDATED }, error: null };
    expect(await setAccidentStatus({}, form({}))).toEqual({});
    expect(updates).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a database refusal for lack of rights is forbidden", async () => {
    updateResult = { data: null, error: { code: "42501", message: "denied" } };
    expect(await setAccidentStatus({}, form({}))).toMatchObject({ error: "forbidden" });
  });
});
