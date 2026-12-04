// Load comment actions (0048): the guard first, the room, the database's refusals as form errors, the audit rows (never the text).
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "22222222-2222-4222-8222-222222222222";
const ROW = "33333333-3333-4333-8333-333333333333";
const VERSION = "2026-12-03T10:00:00.123456+00:00";

const calls: string[] = [];
const rpc = vi.fn();
const audit = vi.fn();
let denied = false;
let res: { data: unknown; error: { code: string; message: string } | null };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (m: string, l: string) => {
    calls.push(`guard:${m}:${l}`);
    if (denied) throw new Error("forbidden");
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      calls.push(`rpc:${name}`);
      rpc(name, args);
      return res;
    },
  }),
}));

import { errorMessage } from "@/lib/errors/messages";
import { addLoadComment, editLoadComment, removeLoadComment } from "./load-comments";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...o })) f.set(k, v);
  return f;
};
const add = (o: Record<string, string> = {}) => addLoadComment({}, fd({ load_id: LOAD, body: " Gate code 4411\r\nAsk for Sam ", ...o }));
const edit = (o: Record<string, string> = {}) => editLoadComment({}, fd({ id: ROW, updated_at: VERSION, body: "New text", ...o }));
const remove = (o: Record<string, string> = {}) => removeLoadComment({}, fd({ id: ROW, ...o }));
const ALL = [add, edit, remove];

beforeEach(() => {
  calls.length = 0;
  rpc.mockClear();
  audit.mockReset();
  denied = false;
  res = { data: LOAD, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it.each(ALL)("asks for loads edit first, and stops there without it", async (run) => {
  denied = true;
  await expect(run()).rejects.toThrow("forbidden");
  expect(calls).toEqual(["guard:loads:edit"]);
});

it.each(ALL)("refuses a form opened in another room", async (run) => {
  const r = await run({ room_id: "44444444-4444-4444-8444-444444444444" });
  expect(r.error).toBe("room_changed");
  expect(rpc).not.toHaveBeenCalled();
});

it("add sends the trimmed text with plain line ends, and audits without it", async () => {
  res = { data: ROW, error: null };
  expect(await add()).toEqual({});
  expect(rpc).toHaveBeenCalledWith("load_comment_add", { p_org: ROOM, p_load: LOAD, p_body: "Gate code 4411\nAsk for Sam" });
  expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action: "comment_add", payload: { comment_id: ROW } });
});

it("edit and remove audit the comment's own load", async () => {
  expect(await edit()).toEqual({});
  expect(rpc).toHaveBeenCalledWith("load_comment_edit", { p_org: ROOM, p_comment: ROW, p_expected_updated_at: VERSION, p_body: "New text" });
  expect(audit).toHaveBeenLastCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action: "comment_edit", payload: { comment_id: ROW } });
  expect(await remove()).toEqual({});
  expect(rpc).toHaveBeenLastCalledWith("load_comment_remove", { p_org: ROOM, p_comment: ROW });
  expect(audit).toHaveBeenLastCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action: "comment_remove", payload: { comment_id: ROW } });
});

it.each([
  [" \n ", "required"],
  ["x".repeat(2001), "comment_too_long"],
])("refuses a body that is empty or too long", async (body, code) => {
  for (const run of [add, edit]) expect((await run({ body })).fieldErrors).toEqual({ body: code });
  expect(rpc).not.toHaveBeenCalled();
});

it("accepts 2000 characters with line ends counted once", async () => {
  expect(await add({ body: `${"x\r\n".repeat(999)}xx` })).toEqual({});
});

it("refuses a malformed id", async () => {
  expect((await add({ load_id: "x" })).error).toBe("not_found");
  expect((await edit({ id: "x" })).error).toBe("not_found");
  expect((await remove({ id: "x" })).error).toBe("not_found");
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["comment_locked", "load_archived", "not_found", "stale_record"])("shows the database's %s", async (message) => {
  res = { data: null, error: { code: "P0001", message } };
  const r = await edit();
  expect(r.error).toBe(message);
  expect(r.values?.body).toBe("New text");
  expect(errorMessage(message)).not.toBe(errorMessage("no_such_code"));
  expect(audit).not.toHaveBeenCalled();
});

it("an unknown database error reads save_failed", async () => {
  res = { data: null, error: { code: "XX000", message: "boom" } };
  expect((await add()).error).toBe("save_failed");
});

it("a failed audit keeps the saved comment and does not offer the text again", async () => {
  audit.mockRejectedValue(new Error("down"));
  expect(await add()).toEqual({ error: "audit_failed", values: {} });
});
