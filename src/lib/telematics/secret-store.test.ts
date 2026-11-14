import { getRoomSecret, hasRoomSecret, setRoomSecret, TOKEN_SECRET } from "./secret-store";
import { fakeAdmin, type Answer } from "./testing/fake-admin";

const ORG = "00000000-0000-4000-8000-0000000000aa";
const TOKEN = "samsara-fake-token-store-0001";

function client(answer: (fn: string, args: Record<string, unknown>) => Answer) {
  return fakeAdmin({ rpc: answer });
}

describe("secret-store", () => {
  it("names the token secret as the database checks it", () => {
    expect(TOKEN_SECRET).toBe("samsara_token");
    expect(TOKEN_SECRET).toMatch(/^[a-z_]{1,40}$/);
  });

  it("reads through get_room_secret, trimmed, blank as none", async () => {
    for (const [stored, read] of [
      [`  ${TOKEN}\n`, TOKEN],
      ["", null],
      ["   ", null],
      [null, null],
      [42, null],
    ] as const) {
      const d = client(() => ({ data: stored, error: null }));
      expect(await getRoomSecret(d.client, ORG, TOKEN_SECRET)).toBe(read);
      expect(d.rpcs).toEqual([{ fn: "get_room_secret", args: { p_org: ORG, p_name: TOKEN_SECRET } }]);
    }
  });

  it("writes through set_room_secret, trimmed; blank or null deletes", async () => {
    for (const [given, sent] of [
      [`  ${TOKEN} `, TOKEN],
      ["   ", null],
      [null, null],
    ] as const) {
      const d = client(() => ({ data: null, error: null }));
      await setRoomSecret(d.client, ORG, TOKEN_SECRET, given);
      expect(d.rpcs).toEqual([{ fn: "set_room_secret", args: { p_org: ORG, p_name: TOKEN_SECRET, p_secret: sent } }]);
    }
  });

  it("fails with a fixed code, never the database's text or the value", async () => {
    const cases: [string, string][] = [
      ["invalid_secret_value", "invalid_secret_value"],
      ["invalid_secret_room", "invalid_secret_room"],
      ["invalid_secret_name", "invalid_secret_name"],
      [`something about ${TOKEN}`, "secret_write_failed"],
    ];
    for (const [message, code] of cases) {
      const d = client(() => ({ data: null, error: { code: "P0001", message } }));
      const e = await setRoomSecret(d.client, ORG, TOKEN_SECRET, TOKEN).then(
        () => null,
        (x: unknown) => x as Error,
      );
      expect(e?.message).toBe(code);
      for (const s of [String(e), JSON.stringify(e), e?.stack ?? ""]) expect(s).not.toContain(TOKEN);
    }
    const r = client(() => ({ data: null, error: { message: `read failed ${TOKEN}` } }));
    const e = await getRoomSecret(r.client, ORG, TOKEN_SECRET).then(
      () => null,
      (x: unknown) => x as Error,
    );
    expect(e?.message).toBe("secret_read_failed");
  });

  it("asks has_room_secret yes or no, never reading the value (fix round 1)", async () => {
    for (const [answer, yes] of [
      [true, true],
      [false, false],
      [null, false],
    ] as const) {
      const d = client(() => ({ data: answer, error: null }));
      expect(await hasRoomSecret(d.client, ORG, TOKEN_SECRET)).toBe(yes);
      expect(d.rpcs).toEqual([{ fn: "has_room_secret", args: { p_org: ORG, p_name: TOKEN_SECRET } }]);
    }
    const bad = client(() => ({ data: null, error: { message: "down" } }));
    await expect(hasRoomSecret(bad.client, ORG, TOKEN_SECRET)).rejects.toThrow("secret_read_failed");
    await expect(hasRoomSecret(bad.client, ORG, "Bad")).rejects.toThrow("invalid_secret_name");
  });

  it("refuses a malformed name before calling the database", async () => {
    const d = client(() => ({ data: null, error: null }));
    await expect(getRoomSecret(d.client, ORG, "../x")).rejects.toThrow("invalid_secret_name");
    await expect(setRoomSecret(d.client, ORG, "Samsara", TOKEN)).rejects.toThrow("invalid_secret_name");
    expect(d.rpcs).toEqual([]);
  });
});
