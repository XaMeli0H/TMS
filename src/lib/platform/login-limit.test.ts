import { clientIp, emailKey, LOGIN_LIMIT, windowStart } from "./login-limit";

const h = (xff?: string) => new Headers(xff === undefined ? {} : { "x-forwarded-for": xff });

describe("login limiter rules", () => {
  it("window starts 15 minutes before now by default, shorter when asked", () => {
    const now = new Date("2026-11-14T12:00:00Z");
    expect(windowStart(now).toISOString()).toBe("2026-11-14T11:45:00.000Z");
    expect(windowStart(now, 2_000).toISOString()).toBe("2026-11-14T11:59:58.000Z");
  });

  it("limits are 8 per pair and 40 per IP", () => {
    expect(LOGIN_LIMIT).toMatchObject({ perPair: 8, perIp: 40 });
  });

  it("keys an email by a SHA-256 of its lower-cased, trimmed form", () => {
    const k = emailKey("  Alice@Example.COM ");
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).toBe(emailKey("alice@example.com"));
    expect(k).not.toContain("alice");
  });
});

describe("clientIp", () => {
  it("takes the first hop of x-forwarded-for", () => {
    expect(clientIp(h("203.0.113.7, 10.0.0.1"))).toBe("203.0.113.7");
    expect(clientIp(h("  198.51.100.4  "))).toBe("198.51.100.4");
  });

  it("strips an IPv4 port", () => {
    expect(clientIp(h("203.0.113.7:51234"))).toBe("203.0.113.7");
  });

  it("maps IPv4-mapped IPv6 to the plain IPv4 address", () => {
    expect(clientIp(h("::ffff:203.0.113.7"))).toBe("203.0.113.7");
    expect(clientIp(h("::FFFF:cb00:7107"))).toBe("203.0.113.7");
    expect(clientIp(h("::ffff:203.0.113.7"))).toBe(clientIp(h("203.0.113.7")));
  });

  it("reduces IPv6 to its /64 prefix: same /64 same key, different /64 different key", () => {
    const a = clientIp(h("2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
    expect(a).toBe("2001:db8:1:2::/64");
    expect(clientIp(h("2001:db8:1:2::1"))).toBe(a);
    expect(clientIp(h("2001:0db8:0001:0002:ffff::"))).toBe(a);
    expect(clientIp(h("2001:db8:1:3::1"))).not.toBe(a);
    expect(clientIp(h("2001:db8::1"))).toBe("2001:db8:0:0::/64");
    expect(clientIp(h("::1"))).toBe("0:0:0:0::/64");
  });

  it("normalises brackets, ports, upper case and zone ids", () => {
    expect(clientIp(h("[2001:db8::1]:443"))).toBe("2001:db8:0:0::/64");
    expect(clientIp(h("[2001:DB8::1]"))).toBe("2001:db8:0:0::/64");
    expect(clientIp(h("2001:DB8:1:2::ABCD"))).toBe("2001:db8:1:2::/64");
    expect(clientIp(h("fe80::1%eth0"))).toBe("fe80:0:0:0::/64");
  });

  it("falls back to a constant for missing, empty or malformed input", () => {
    expect(clientIp(h())).toBe("unknown");
    expect(clientIp(h(""))).toBe("unknown");
    expect(clientIp(h(" , "))).toBe("unknown");
    expect(clientIp(h("not-an-ip"))).toBe("unknown");
    expect(clientIp(h("999.1.1.1"))).toBe("unknown");
    expect(clientIp(h("2001:db8::1::2"))).toBe("unknown");
    expect(clientIp(h("x".repeat(200)))).toBe("unknown");
  });
});
