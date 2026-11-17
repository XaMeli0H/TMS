import { SITEVERIFY_URL, turnstileConfig, verifyTurnstile, type FetchLike } from "./turnstile";

const config = { siteKey: "site-key", secret: "secret-key" };

function answering(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const fetch: FetchLike = async (url, req) => {
    calls.push({ url, body: req.body });
    return { ok: init.ok ?? true, status: init.status ?? 200, json: async () => body };
  };
  return { fetch, calls };
}

describe("turnstileConfig", () => {
  it("is on only with both keys, not blank", () => {
    expect(turnstileConfig({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "a", TURNSTILE_SECRET_KEY: "b" })).toEqual({ siteKey: "a", secret: "b" });
    expect(turnstileConfig({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "a" })).toBeNull();
    expect(turnstileConfig({ TURNSTILE_SECRET_KEY: "b" })).toBeNull();
    expect(turnstileConfig({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: " ", TURNSTILE_SECRET_KEY: "b" })).toBeNull();
    expect(turnstileConfig({})).toBeNull();
  });
});

describe("verifyTurnstile", () => {
  it("feature off: nothing is checked and nothing is called", async () => {
    const { fetch, calls } = answering({ success: false });
    expect(await verifyTurnstile({ config: null, token: undefined, ip: null, fetch })).toEqual({ kind: "off" });
    expect(calls).toEqual([]);
  });

  it("success: asks siteverify with the secret, the token and the IP", async () => {
    const { fetch, calls } = answering({ success: true });
    expect(await verifyTurnstile({ config, token: "tok", ip: "203.0.113.7", fetch })).toEqual({ kind: "passed" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SITEVERIFY_URL);
    expect(Object.fromEntries(calls[0].body)).toEqual({ secret: "secret-key", response: "tok", remoteip: "203.0.113.7" });
  });

  it("no IP: remoteip is left out", async () => {
    const { fetch, calls } = answering({ success: true });
    await verifyTurnstile({ config, token: "tok", ip: null, fetch });
    expect(calls[0].body.has("remoteip")).toBe(false);
  });

  it("failure: Cloudflare's no refuses the attempt", async () => {
    const { fetch } = answering({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch })).toEqual({ kind: "failed", reason: "rejected" });
    const spent = answering({ success: false, "error-codes": ["timeout-or-duplicate"] });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch: spent.fetch })).toEqual({ kind: "failed", reason: "rejected" });
  });

  it("missing token: refused without asking Cloudflare", async () => {
    for (const token of [undefined, null, "", "   ", 42]) {
      const { fetch, calls } = answering({ success: true });
      expect(await verifyTurnstile({ config, token, ip: null, fetch })).toEqual({ kind: "failed", reason: "missing_token" });
      expect(calls).toEqual([]);
    }
  });

  it("a token longer than Cloudflare issues is refused without asking", async () => {
    const { fetch, calls } = answering({ success: true });
    expect(await verifyTurnstile({ config, token: "x".repeat(2049), ip: null, fetch })).toEqual({ kind: "failed", reason: "rejected" });
    expect(calls).toEqual([]);
  });

  it("timeout: the attempt goes through, marked as a timeout", async () => {
    let aborted = false;
    const fetch: FetchLike = (_url, req) =>
      new Promise((_resolve, reject) => {
        req.signal.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch, timeoutMs: 10 })).toEqual({ kind: "skipped", code: "captcha_timeout" });
    expect(aborted).toBe(true);
  });

  it("timeout while the answer's body hangs: still bounded", async () => {
    const fetch: FetchLike = async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch, timeoutMs: 10 })).toEqual({ kind: "skipped", code: "captcha_timeout" });
  });

  it("Cloudflare unreachable, erroring or answering nonsense: the attempt goes through with a code", async () => {
    const down: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch: down })).toEqual({ kind: "skipped", code: "captcha_unreachable" });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch: answering({}, { ok: false, status: 503 }).fetch })).toEqual({
      kind: "skipped",
      code: "captcha_cloudflare_error",
    });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch: answering("<html>").fetch })).toEqual({ kind: "skipped", code: "captcha_bad_answer" });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch: answering({ success: false, "error-codes": ["internal-error"] }).fetch })).toEqual({
      kind: "skipped",
      code: "captcha_cloudflare_error",
    });
  });

  it("a wrong secret is our configuration, not the visitor: through, with its own code", async () => {
    const { fetch } = answering({ success: false, "error-codes": ["invalid-input-secret"] });
    expect(await verifyTurnstile({ config, token: "tok", ip: null, fetch })).toEqual({ kind: "skipped", code: "captcha_config" });
  });
});
