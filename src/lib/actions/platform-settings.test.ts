// The platform's Anthropic key actions: the guard runs before the form is read,
// the key goes only to the secret store (trimmed), and it never reaches the
// audit row or the returned state.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const KEY = "sk-ant-api03-fake";
const order: string[] = [];
const stored: (string | null)[] = [];
const audits: Record<string, unknown>[] = [];
let session: { isPlatformAdmin: boolean; organization: { id: string } | null } | null = null;
let storeFails = false;

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/auth/guards", () => ({
  requirePlatform: async () => {
    order.push("guard");
    if (!session) throw new ActionError("unauthenticated");
    if (!session.isPlatformAdmin) throw new ActionError("forbidden");
    return session;
  },
}));
vi.mock("@/lib/platform/secrets", () => ({
  putAnthropicKey: async (v: string | null) => {
    order.push("store");
    if (storeFails) throw new Error("secret_write_failed");
    stored.push(v);
  },
}));
vi.mock("@/lib/platform/audit", () => ({
  recordPlatformOnlyAuditEvent: async (e: Record<string, unknown>) => {
    order.push("audit");
    audits.push(e);
  },
}));

const { removeAnthropicKey, saveAnthropicKey } = await import("./platform-settings");

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  order.length = 0;
  stored.length = 0;
  audits.length = 0;
  session = { isPlatformAdmin: true, organization: { id: ROOM } };
  storeFails = false;
});

describe("saveAnthropicKey", () => {
  it("refuses a non-admin before reading the form", async () => {
    session = { isPlatformAdmin: false, organization: { id: ROOM } };
    const f = form({ key: KEY });
    const get = vi.spyOn(f, "get");
    await expect(saveAnthropicKey({}, f)).rejects.toMatchObject({ code: "forbidden" });
    expect(get).not.toHaveBeenCalled();
    expect(order).toEqual(["guard"]);
  });

  it("stores the trimmed key and audits without it", async () => {
    const r = await saveAnthropicKey({}, form({ key: `  ${KEY}\n` }));
    expect(r).toEqual({ done: "set" });
    expect(stored).toEqual([KEY]);
    expect(order).toEqual(["guard", "store", "audit"]);
    expect(audits).toEqual([{ organizationId: ROOM, entityType: "platform_setting", entityId: null, action: "anthropic_key_set" }]);
    expect(JSON.stringify(audits)).not.toContain("sk-ant");
  });

  it("refuses what is not an Anthropic key, and a key over 4096 characters", async () => {
    for (const key of ["", "abc", "sk-ant", `sk-ant-${"x".repeat(4090)}`]) {
      expect(await saveAnthropicKey({}, form({ key }))).toEqual({ fieldErrors: { key: "invalid_key" } });
    }
    expect(stored).toEqual([]);
  });

  it("a failed store is save_failed, with nothing audited and no key in the state", async () => {
    storeFails = true;
    const r = await saveAnthropicKey({}, form({ key: KEY }));
    expect(r).toEqual({ error: "save_failed" });
    expect(audits).toEqual([]);
  });

  it("needs an active room for the audit row", async () => {
    session = { isPlatformAdmin: true, organization: null };
    expect(await saveAnthropicKey({}, form({ key: KEY }))).toEqual({ error: "platform_room_required" });
    expect(await removeAnthropicKey()).toEqual({ error: "platform_room_required" });
    expect(stored).toEqual([]);
    expect(audits).toEqual([]);
  });
});

describe("removeAnthropicKey", () => {
  it("deletes the key and audits the removal", async () => {
    expect(await removeAnthropicKey()).toEqual({ done: "removed" });
    expect(stored).toEqual([null]);
    expect(audits).toEqual([{ organizationId: ROOM, entityType: "platform_setting", entityId: null, action: "anthropic_key_removed" }]);
  });

  it("refuses a non-admin before anything", async () => {
    session = null;
    await expect(removeAnthropicKey()).rejects.toMatchObject({ code: "unauthenticated" });
    expect(order).toEqual(["guard"]);
  });
});
