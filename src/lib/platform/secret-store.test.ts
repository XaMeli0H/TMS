import { fakeAdmin, type Answer } from "@/lib/telematics/testing/fake-admin";
import { ANTHROPIC_KEY, getPlatformSecret, hasPlatformSecret, setPlatformSecret } from "./secret-store";

const KEY = "sk-ant-fake-0001";

function client(answer: (fn: string, args: Record<string, unknown>) => Answer) {
  return fakeAdmin({ rpc: answer });
}

describe("platform secrets", () => {
  it("names the Anthropic key as the database checks it", () => {
    expect(ANTHROPIC_KEY).toBe("anthropic_api_key");
    expect(ANTHROPIC_KEY).toMatch(/^[a-z_]{1,40}$/);
  });

  it("writes through set_platform_secret, trimmed; blank or null deletes", async () => {
    for (const [given, sent] of [
      [`  ${KEY} `, KEY],
      ["   ", null],
      [null, null],
    ] as const) {
      const d = client(() => ({ data: null, error: null }));
      await setPlatformSecret(d.client, ANTHROPIC_KEY, given);
      expect(d.rpcs).toEqual([{ fn: "set_platform_secret", args: { p_name: ANTHROPIC_KEY, p_secret: sent } }]);
    }
  });

  it("reads through get_platform_secret, trimmed, blank as none; has asks without decrypting", async () => {
    for (const [stored, read] of [
      [` ${KEY}\n`, KEY],
      ["  ", null],
      [null, null],
    ] as const) {
      const d = client(() => ({ data: stored, error: null }));
      expect(await getPlatformSecret(d.client, ANTHROPIC_KEY)).toBe(read);
      expect(d.rpcs).toEqual([{ fn: "get_platform_secret", args: { p_name: ANTHROPIC_KEY } }]);
    }
    const d = client(() => ({ data: true, error: null }));
    expect(await hasPlatformSecret(d.client, ANTHROPIC_KEY)).toBe(true);
    expect(d.rpcs).toEqual([{ fn: "has_platform_secret", args: { p_name: ANTHROPIC_KEY } }]);
  });

  it("fails with fixed codes, never the value", async () => {
    await expect(setPlatformSecret(client(() => ({ data: null, error: { message: "invalid_secret_value" } })).client, ANTHROPIC_KEY, KEY)).rejects.toThrow("invalid_secret_value");
    await expect(setPlatformSecret(client(() => ({ data: null, error: { message: `boom ${KEY}` } })).client, ANTHROPIC_KEY, KEY)).rejects.toThrow(/^secret_write_failed$/);
    await expect(getPlatformSecret(client(() => ({ data: null, error: { message: "x" } })).client, ANTHROPIC_KEY)).rejects.toThrow("secret_read_failed");
    await expect(setPlatformSecret(client(() => ({ data: null, error: null })).client, "Bad-Name", KEY)).rejects.toThrow("invalid_secret_name");
  });
});
