// @vitest-environment node
// The proxy's request header `x-tms-pathname` (fix round 1, minor 2): always
// the request's own pathname, never the client's value, on the plain path and
// on the path that refreshes the auth cookies (setAll).
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ refresh: false, signedIn: true }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, o: { cookies: { setAll: (c: { name: string; value: string; options: object }[], h: Record<string, string>) => void } }) => ({
    auth: {
      getClaims: async () => {
        if (auth.refresh) o.cookies.setAll([{ name: "sb-access", value: "new", options: { path: "/" } }], { "cache-control": "private, no-store" });
        return { data: auth.signedIn ? { claims: { sub: "u1" } } : null, error: null };
      },
    },
  }),
}));

import { proxy } from "./proxy";

const HEADER = "x-middleware-request-x-tms-pathname";
const forged = (path: string, headers: Record<string, string>) => new NextRequest(`http://tms.test${path}`, { headers });

beforeEach(() => {
  auth.refresh = false;
  auth.signedIn = true;
});

describe("proxy: x-tms-pathname", () => {
  it("overwrites a forged value with the pathname (no query), on the plain path", async () => {
    const res = await proxy(forged("/loads?q=%2Flive", { "x-tms-pathname": "/live" }));
    expect(res.headers.get(HEADER)).toBe("/loads");
  });

  it("does the same on the path that refreshes the auth cookies", async () => {
    auth.refresh = true;
    const res = await proxy(forged("/loads?q=%2Flive", { "X-TMS-Pathname": "/live" }));
    expect(res.headers.get(HEADER)).toBe("/loads");
    expect(res.cookies.get("sb-access")?.value).toBe("new");
  });

  it("sets it when the client sent none", async () => {
    const res = await proxy(forged("/live", {}));
    expect(res.headers.get(HEADER)).toBe("/live");
  });

  it("a request without a session is redirected to sign in (the header never reaches a layout)", async () => {
    auth.signedIn = false;
    const res = await proxy(forged("/live", { "x-tms-pathname": "/loads" }));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login?next=%2Flive");
  });
});

describe("proxy: driver link paths (review ruling 5)", () => {
  const t = "A".repeat(43);
  it("answers 404 without a redirect for a wrong shape under /u/ or /api/u/, signed in or not, so a token never lands in next=", async () => {
    for (const signedIn of [false, true]) {
      auth.signedIn = signedIn;
      for (const p of [`/api/u/${t}/other`, `/U/${t}`, `/u/${t}/x`, "/api/u"]) {
        const res = await proxy(forged(p, {}));
        expect(res.status, p).toBe(404);
        expect(res.headers.get("location"), p).toBeNull();
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      }
    }
  });

  it("lets the admitted shapes through without a session", async () => {
    auth.signedIn = false;
    for (const p of [`/u/${t}`, `/api/u/${t}/start`, `/api/u/${t}/confirm`]) {
      const res = await proxy(forged(p, {}));
      expect(res.status, p).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });
});
