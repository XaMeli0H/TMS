// Final review A, Minor 8: every response carries the security headers (no
// framing, no MIME sniffing, a referrer policy; HSTS in production), and the
// invite callback page keeps its own stricter ones.
import nextConfig from "../../../next.config";

type Rule = { source: string; headers: { key: string; value: string }[] };

/** The headers Next would send for `path`: every matching rule in order, the last value of a key winning (Next's documented behaviour). */
async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = ((await nextConfig.headers?.()) ?? []) as Rule[];
  const out: Record<string, string> = {};
  for (const r of rules) {
    const re = new RegExp(`^${r.source.replace(/\/:path\*$/, "(?:/.*)?").replace(/:\w+\*/g, ".*").replace(/:\w+/g, "[^/]+")}$`);
    if (re.test(path)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("security response headers", () => {
  it("every page and route: no framing, no sniffing, a referrer policy", async () => {
    for (const path of ["/", "/loads", "/live", "/settings/telematics", "/api/telematics/sync", "/login"]) {
      const h = await headersFor(path);
      expect(h["x-frame-options"], path).toBe("DENY");
      expect(h["content-security-policy"], path).toBe("frame-ancestors 'none'");
      expect(h["x-content-type-options"], path).toBe("nosniff");
      expect(h["referrer-policy"], path).toBe(path === "/login" ? "no-referrer" : "strict-origin-when-cross-origin");
    }
  });

  it("sets no script, style, connect, img or worker policy (the map's worker and tiles stay unrestricted)", async () => {
    const csp = (await headersFor("/live"))["content-security-policy"];
    expect(csp).not.toMatch(/script-src|style-src|connect-src|img-src|worker-src|default-src/);
  });

  it("HSTS only in production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await headersFor("/loads"))["strict-transport-security"]).toBeUndefined();
    vi.stubEnv("NODE_ENV", "production");
    expect((await headersFor("/loads"))["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
  });

  it("the sign-in page and its sub-pages (a room invitation's link may ride in `next`): no referrer, noindex", async () => {
    for (const path of ["/login", "/login/forgot"]) {
      const h = await headersFor(path);
      expect(h["referrer-policy"], path).toBe("no-referrer");
      expect(h["x-robots-tag"], path).toBe("noindex, nofollow");
      expect(h["x-frame-options"], path).toBe("DENY");
    }
  });

  it("the invite callback page keeps no-referrer and noindex", async () => {
    const h = await headersFor("/auth/callback");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["x-robots-tag"]).toBe("noindex, nofollow");
    expect(h["x-frame-options"]).toBe("DENY");
  });

  it("the driver upload link's page and routes: no referrer, noindex, no-store, and the common headers", async () => {
    const t = "A".repeat(43);
    for (const path of [`/u/${t}`, `/api/u/${t}/start`, `/api/u/${t}/confirm`]) {
      const h = await headersFor(path);
      expect(h["referrer-policy"], path).toBe("no-referrer");
      expect(h["x-robots-tag"], path).toBe("noindex, nofollow");
      expect(h["cache-control"], path).toBe("no-store");
      expect(h["x-frame-options"], path).toBe("DENY");
    }
    expect((await headersFor("/loads"))["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("the road-camera still: no referrer, a sandbox policy that still forbids framing, and the common headers", async () => {
    const h = await headersFor("/live/still/22222222-2222-4222-8222-222222222222");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["content-security-policy"]).toBe("default-src 'none'; sandbox; frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect((await headersFor("/live"))["content-security-policy"]).toBe("frame-ancestors 'none'");
  });

  it("a room file's view address: no referrer (it redirects to a signed link), the rest unchanged", async () => {
    const h = await headersFor("/files/22222222-2222-4222-8222-222222222222");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["x-frame-options"]).toBe("DENY");
    expect((await headersFor("/files"))["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });
});
