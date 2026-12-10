// The still route: Live map viewers only, the active room's row only, Samsara's link read server-side and never sent on;
// the bytes are streamed under a 10 s timeout, an image type and 5 MB; a redirect is followed by hand to a public https name. Anything else is a plain 404.
const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "22222222-2222-4222-8222-222222222222";
const LINK = "https://s3.samsara.com/still.jpg?sig=SECRET-LINK-PART";
const FUTURE = new Date(Date.now() + 3600_000).toISOString();

let denied = false;
const guards: string[] = [];
vi.mock("@/lib/auth/guards", () => ({
  requireModule: async (m: string, l?: string) => {
    guards.push(`${m}:${l ?? "view"}`);
    if (denied) throw new Error("NEXT_REDIRECT");
    return { organization: { id: ROOM } };
  },
}));
let row: { data: unknown; error: unknown } = { data: null, error: null };
const eqCalls: [string, unknown][] = [];
let selected = "";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    b.select = (c: string) => ((selected = c), b);
    b.eq = (k: string, v: unknown) => (eqCalls.push([k, v]), b);
    b.maybeSingle = async () => row;
    return { from: (t: string) => (t === "truck_camera_stills" ? b : (() => { throw new Error(`unexpected table ${t}`); })()) };
  },
}));
let link: { url: string; expiresAt: string } | null = null;
const linkCalls: [string, string][] = [];
vi.mock("@/lib/telematics/stills", () => ({ readStillLink: async (o: string, t: string) => (linkCalls.push([o, t]), link) }));

vi.mock("@/lib/telematics/still-image", async (orig) => ({ ...(await orig<typeof import("@/lib/telematics/still-image")>()), STILL_FETCH_TIMEOUT_MS: 50 }));

import { GET } from "./route";

const call = (id: string) => GET(new Request(`http://localhost/live/still/${id}`), { params: Promise.resolve({ truckId: id }) });
const upstream = vi.fn();
const image = (bytes = 10, type = "image/jpeg", status = 200) => () => Promise.resolve(new Response(new Uint8Array(bytes), { status, headers: { "content-type": type } }));

beforeEach(() => {
  denied = false;
  guards.length = 0;
  eqCalls.length = 0;
  linkCalls.length = 0;
  row = { data: { kind: "trip_end", taken_at: "2026-11-29T10:00:00Z", url_expires_at: FUTURE }, error: null };
  link = { url: LINK, expiresAt: FUTURE };
  upstream.mockReset();
  upstream.mockImplementation(image());
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => vi.unstubAllGlobals());

describe("GET /live/still/[truckId]", () => {
  it("guards with the Live map's view, reads the room's row without the link column, and streams the image with the headers", async () => {
    const res = await call(TRUCK);
    expect(guards).toEqual(["dispatch:view"]);
    expect(selected).toBe("kind, taken_at, url_expires_at");
    expect(eqCalls).toEqual([["organization_id", ROOM], ["truck_id", TRUCK]]);
    expect(linkCalls).toEqual([[ROOM, TRUCK]]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=60");
    // referrer-policy and the sandbox CSP come from next.config.ts (a handler's copy never reaches the browser).
    expect(res.headers.get("referrer-policy")).toBeNull();
    expect((await res.arrayBuffer()).byteLength).toBe(10);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe(LINK);
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    for (const [k, v] of res.headers) expect(`${k}: ${v}`).not.toContain("SECRET-LINK-PART");
  });

  it("is 404 without a session or the Live map, for a malformed id, another room's or a missing row, and an expired one", async () => {
    denied = true;
    expect((await call(TRUCK)).status).toBe(404);
    denied = false;
    expect((await call("nope")).status).toBe(404);
    row = { data: null, error: null };
    expect((await call(TRUCK)).status).toBe(404);
    expect(linkCalls).toEqual([]);
    row = { data: null, error: { code: "42501", message: "x" } };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call(TRUCK)).status).toBe(404);
    log.mockRestore();
    expect(linkCalls).toEqual([]);
    row = { data: { kind: "trip_end", taken_at: "2026-11-29T10:00:00Z", url_expires_at: "2020-01-01T00:00:00Z" }, error: null };
    expect((await call(TRUCK)).status).toBe(404);
    expect(linkCalls).toEqual([]);
    row = { data: { kind: "trip_end", taken_at: "2026-11-29T10:00:00Z", url_expires_at: FUTURE }, error: null };
    link = null;
    expect((await call(TRUCK)).status).toBe(404);
    link = { url: LINK, expiresAt: "2020-01-01T00:00:00Z" };
    expect((await call(TRUCK)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("sends the browser to the demo picture for the simulator's marker, without calling out", async () => {
    link = { url: "sim:camera-still", expiresAt: FUTURE };
    const res = await call(TRUCK);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/demo/camera-still.png");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("is 404 for a non-image, an error status, a redirect, a timeout and a body over 5 MB, logging one reason line and never the link", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const lines = () => log.mock.calls.map((c) => c.join(" "));
    upstream.mockImplementation(image(10, "text/html"));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockImplementation(image(10, "image/svg+xml"));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockImplementation(image(10, "image/jpeg", 403));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockRejectedValue(new TypeError(`redirect mode is set to error: ${LINK}`));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockRejectedValue(new DOMException("The operation timed out", "TimeoutError"));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockRejectedValue(Object.assign(new TypeError(`fetch failed ${LINK}`), { cause: { code: "ECONNRESET" } }));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockImplementation(image(5 * 1024 * 1024 + 1));
    const big = await call(TRUCK);
    expect(big.status).toBe(404);
    expect(await big.text()).toBe("Not found");
    expect(lines()).toEqual([
      "[stills] still not served: type_text/html",
      "[stills] still not served: type_image/svg+xml",
      "[stills] still not served: status_403",
      "[stills] still not served: redirect",
      "[stills] still not served: timeout",
      "[stills] still not served: fetch_failed_TypeError_ECONNRESET",
      "[stills] still not served: too_large",
    ]);
    upstream.mockImplementation(image(5 * 1024 * 1024));
    expect((await call(TRUCK)).status).toBe(200);
    expect(JSON.stringify(log.mock.calls)).not.toContain("SECRET-LINK-PART");
    expect(JSON.stringify(log.mock.calls)).not.toContain("samsara");
    log.mockRestore();
  });

  it("follows Samsara's redirect to where the image is stored, by hand and with the same checks", async () => {
    const STORE = "https://media-store.example-cdn.com/a/still.jpg?sig=SECRET-STORE-PART";
    const to = (location: string) => () => Promise.resolve(new Response(null, { status: 302, headers: { location } }));
    upstream.mockImplementationOnce(to(STORE));
    const res = await call(TRUCK);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(upstream.mock.calls.map((c) => c[0])).toEqual([LINK, STORE]);
    expect(upstream.mock.calls.every((c) => c[1].redirect === "manual")).toBe(true);
    // One timeout covers the whole chain.
    expect(upstream.mock.calls[1][1].signal).toBe(upstream.mock.calls[0][1].signal);
    for (const [k, v] of res.headers) expect(`${k}: ${v}`).not.toContain("SECRET-STORE-PART");

    // A relative hop stays on the asking host.
    upstream.mockReset();
    upstream.mockImplementation(image());
    upstream.mockImplementationOnce(to("/moved/still.jpg"));
    expect((await call(TRUCK)).status).toBe(200);
    expect(upstream.mock.calls[1][0]).toBe("https://s3.samsara.com/moved/still.jpg");
  });

  it("refuses a redirect to a non-public address, one without a target, and a chain past three hops", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const to = (location?: string) => () => Promise.resolve(new Response(null, { status: 302, headers: location ? { location } : {} }));
    for (const bad of ["http://media-store.example-cdn.com/a.jpg", "https://169.254.169.254/latest", "https://localhost/a.jpg", "https://[::1]/a.jpg", "https://db.internal/a.jpg", "https://media-store.example-cdn.com:8443/a.jpg", "https://u:p@media-store.example-cdn.com/a.jpg", undefined]) {
      upstream.mockReset();
      upstream.mockImplementation(to(bad));
      expect((await call(TRUCK)).status).toBe(404);
      expect(upstream).toHaveBeenCalledTimes(1);
    }
    upstream.mockReset();
    upstream.mockImplementation(to("https://media-store.example-cdn.com/again.jpg?sig=SECRET-STORE-PART"));
    expect((await call(TRUCK)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(4);
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual([...Array(8).fill("[stills] still not served: redirect_host"), "[stills] still not served: redirect_loop"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("SECRET");
    expect(JSON.stringify(log.mock.calls)).not.toContain("example-cdn");
    log.mockRestore();
  });

  it("fetches only samsara.com links: another host is 404 (reason host) without a request", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const url of ["https://media.example.test/still.jpg?sig=SECRET-LINK-PART", "https://s3.samsara.com.evil.test/a.jpg", "http://s3.samsara.com/a.jpg"]) {
      link = { url, expiresAt: FUTURE };
      expect((await call(TRUCK)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual(Array(3).fill("[stills] still not served: host"));
    log.mockRestore();
  });

  it("serves a generic-typed answer by the type its bytes show, and refuses generic bytes that are no image", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    for (const type of ["application/octet-stream", "binary/octet-stream", null]) {
      upstream.mockImplementation(() => Promise.resolve(new Response(png, { status: 200, headers: type ? { "content-type": type } : {} })));
      const res = await call(TRUCK);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
    }
    upstream.mockImplementation(() => Promise.resolve(new Response(new TextEncoder().encode("<svg/>"), { status: 200, headers: { "content-type": "application/octet-stream" } })));
    expect((await call(TRUCK)).status).toBe(404);
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual(["[stills] still not served: type_application/octet-stream"]);
    log.mockRestore();
  });

  it("is 404 for a 200 without a body or with an empty one, logging the reason empty (not too_large)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    upstream.mockImplementation(() => Promise.resolve(new Response(null, { status: 200, headers: { "content-type": "image/jpeg" } })));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockImplementation(() => Promise.resolve(new Response(null, { status: 200, headers: { "content-type": "application/octet-stream" } })));
    expect((await call(TRUCK)).status).toBe(404);
    upstream.mockImplementation(image(0));
    expect((await call(TRUCK)).status).toBe(404);
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual(Array(3).fill("[stills] still not served: empty"));
    log.mockRestore();
  });

  it("is 404 for a declared length over 5 MB and cancels the body", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ pull() {}, cancel() { cancelled = true; } });
    upstream.mockResolvedValue(new Response(body, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(5 * 1024 * 1024 + 1) } }));
    expect((await call(TRUCK)).status).toBe(404);
    expect(cancelled).toBe(true);
    vi.restoreAllMocks();
  });

  it("is 404 for a body that stalls mid-read (the timeout covers the body)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    upstream.mockImplementation((_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array([0xff, 0xd8, 0xff]));
          init.signal!.addEventListener("abort", () => c.error(init.signal!.reason));
        },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "image/jpeg" } }));
    });
    expect((await call(TRUCK)).status).toBe(404);
    expect(log.mock.calls.map((c) => c.join(" "))).toEqual(["[stills] still not served: timeout"]);
    log.mockRestore();
  });

  it("stops reading a body that has no length once it passes the cap", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 1;
        c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    upstream.mockResolvedValue(new Response(body, { status: 200, headers: { "content-type": "image/png" } }));
    expect((await call(TRUCK)).status).toBe(404);
    expect(pulled).toBeLessThan(10);
  });
});
