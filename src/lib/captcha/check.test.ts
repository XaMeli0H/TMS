// @vitest-environment node
import { assertCaptcha } from "./check";
import type { FetchLike } from "./turnstile";

const headers = (xff?: string) => new Headers(xff ? { "x-forwarded-for": xff } : {});
function form(token?: string): FormData {
  const f = new FormData();
  if (token !== undefined) f.set("cf-turnstile-response", token);
  return f;
}

let warnings: string[] = [];
beforeEach(() => {
  warnings = [];
  vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void warnings.push(a.map(String).join(" ")));
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "very-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("assertCaptcha", () => {
  it("off when either key is unset: nothing is called", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    const fetch = vi.fn<FetchLike>();
    await expect(assertCaptcha(form(), headers(), fetch)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("no token: captcha_failed, without asking Cloudflare", async () => {
    const fetch = vi.fn<FetchLike>();
    await expect(assertCaptcha(form(), headers(), fetch)).rejects.toMatchObject({ code: "captcha_failed" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Cloudflare says no: captcha_failed; yes: through, with the visitor's IP sent", async () => {
    const no: FetchLike = async () => ({ ok: true, status: 200, json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) });
    await expect(assertCaptcha(form("tok"), headers(), no)).rejects.toMatchObject({ code: "captcha_failed" });
    const yes = vi.fn<FetchLike>(async () => ({ ok: true, status: 200, json: async () => ({ success: true }) }));
    await expect(assertCaptcha(form("tok"), headers("203.0.113.7, 10.0.0.1"), yes)).resolves.toBeUndefined();
    expect(yes.mock.calls[0][1].body.get("remoteip")).toBe("203.0.113.7");
  });

  it("Cloudflare down: through, one warning with a code, never the token or the secret", async () => {
    const down: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(assertCaptcha(form("the-token"), headers(), down)).resolves.toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("captcha_unreachable");
    expect(warnings[0]).not.toContain("the-token");
    expect(warnings[0]).not.toContain("very-secret");
  });
});
