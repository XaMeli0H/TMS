import { describe, expect, it, vi } from "vitest";
import { cutPayload, MAX_PAYLOAD_BYTES, pushConfigured, sendPush, type PushSub } from "./push";

vi.mock("server-only", () => ({}));

const ENV = { VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:ops@example.com" };
const sub = (n: number): PushSub => ({ id: `s${n}`, endpoint: `https://push.example.com/${n}`, p256dh: "k", auth: "a" });
const PAYLOAD = { title: "Late risk", body: "Load 1042 · Dallas, TX · no truck position", url: "/notifications/n1" };

describe("pushConfigured", () => {
  it("needs all three VAPID values", () => {
    expect(pushConfigured(ENV)).toBe(true);
    expect(pushConfigured({ ...ENV, VAPID_PRIVATE_KEY: " " })).toBe(false);
    expect(pushConfigured({})).toBe(false);
  });
});

describe("sendPush", () => {
  it("gone endpoint: one 410 among three, two sent, one gone, no throw", async () => {
    const send = vi.fn(async (s: PushSub) => {
      if (s.id === "s2") throw Object.assign(new Error("gone"), { statusCode: 410 });
    });
    const r = await sendPush([sub(1), sub(2), sub(3)], PAYLOAD, { env: ENV, send });
    expect(r).toEqual({ sent: ["s1", "s3"], gone: ["s2"], failed: [] });
  });

  it("other errors are failures, not gone", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("boom"), { statusCode: 500 });
    });
    expect(await sendPush([sub(1)], PAYLOAD, { env: ENV, send })).toEqual({ sent: [], gone: [], failed: ["s1"] });
  });

  it("unset VAPID sends nothing", async () => {
    const send = vi.fn();
    expect(await sendPush([sub(1)], PAYLOAD, { env: {}, send })).toEqual({ sent: [], gone: [], failed: [] });
    expect(send).not.toHaveBeenCalled();
  });

  it("a payload over 3 000 bytes is cut", () => {
    const text = cutPayload({ title: "T".repeat(200), body: "é".repeat(4000), url: "/notifications/n1" });
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    expect(JSON.parse(text)).toMatchObject({ url: "/notifications/n1" });
    expect(JSON.parse(text).body.endsWith("…")).toBe(true);
  });
});
