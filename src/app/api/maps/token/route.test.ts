// @vitest-environment node
// The MapKit token route: the session guard runs first, 404 when Apple Maps
// is not configured, no-store, a three-part JWT, nothing secret in errors.
// The key pair is made here; the real key is never read.
import { generateKeyPairSync } from "node:crypto";
import { requireSession } from "@/lib/auth/guards";
import * as route from "./route";

vi.mock("@/lib/auth/guards", () => ({ requireSession: vi.fn(async () => ({ userId: "u1" })) }));

const PEM = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const KEYS = ["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY", "NEXT_PUBLIC_SITE_URL"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

function configure(over: Partial<Record<(typeof KEYS)[number], string>> = {}) {
  Object.assign(process.env, { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: PEM, NEXT_PUBLIC_SITE_URL: "http://localhost:3200", ...over });
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  vi.mocked(requireSession).mockClear();
});
afterAll(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("GET /api/maps/token", () => {
  it("exports GET and its segment config only", () => {
    expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("runs the session guard before anything else and stops when it throws", async () => {
    configure();
    vi.mocked(requireSession).mockImplementationOnce(async () => {
      throw new Error("NEXT_REDIRECT");
    });
    await expect(route.GET()).rejects.toThrow("NEXT_REDIRECT");
    expect(requireSession).toHaveBeenCalledTimes(1);
  });

  it("answers a three-part JWT as text, no-store", async () => {
    configure();
    const res = await route.GET();
    expect(requireSession).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    const body = await res.text();
    expect(body.split(".")).toHaveLength(3);
    expect(body).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("answers 404, no-store, when Apple Maps is not configured, saying nothing of the configuration", async () => {
    for (const over of [{}, { APPLE_MAPS_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nbroken\n-----END PRIVATE KEY-----" }]) {
      for (const k of KEYS) delete process.env[k];
      if (Object.keys(over).length) configure(over);
      const res = await route.GET();
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.text();
      expect(body).toBe("Not found");
      expect(body).not.toMatch(/PRIVATE|BEGIN|TEAM000001|KEY0000001|APPLE_MAPS/);
    }
  });
});
