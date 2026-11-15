import fixture from "./fixtures/census-match.json";
import { geocodeAddress, geocoderProvider, type GeocodeAddress } from "./geocode";

const addr: GeocodeAddress = { line1: "1200 W Fulton St", city: "Chicago", state: "IL", zip: "60607" };

function respond(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
}

describe("geocoderProvider", () => {
  it("is none unless TMS_GEOCODER is census", () => {
    expect(geocoderProvider({})).toBe("none");
    expect(geocoderProvider({ TMS_GEOCODER: "census" })).toBe("census");
    expect(geocoderProvider({ TMS_GEOCODER: "none" })).toBe("none");
    expect(geocoderProvider({ TMS_GEOCODER: "Census" })).toBe("none");
    expect(geocoderProvider({ TMS_GEOCODER: "google" })).toBe("none");
  });
});

describe("geocodeAddress", () => {
  it("never calls fetch when the provider is none", async () => {
    const f = vi.fn();
    expect(await geocodeAddress(addr, { provider: "none", fetch: f as unknown as typeof fetch })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("is off by default: no provider in the environment means no request", async () => {
    const f = vi.fn();
    vi.stubEnv("TMS_GEOCODER", "");
    try {
      expect(await geocodeAddress(addr, { fetch: f as unknown as typeof fetch })).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("reads the first census match", async () => {
    const f = respond(fixture);
    expect(await geocodeAddress(addr, { provider: "census", fetch: f })).toEqual({
      lat: 41.8781,
      lng: -87.6298,
      matchedAddress: "1200 W FULTON ST, CHICAGO, IL, 60607",
    });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(f).mock.calls[0] as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://geocoding.geo.census.gov/geocoder/locations/address");
    expect(u.searchParams.get("benchmark")).toBe("Public_AR_Current");
    expect(u.searchParams.get("format")).toBe("json");
    expect(u.searchParams.get("state")).toBe("IL");
    expect(u.searchParams.get("street")).toBe("1200 W Fulton St");
    expect(u.searchParams.get("city")).toBe("Chicago");
    expect(u.searchParams.get("zip")).toBe("60607");
    // Only the address and the two fixed parameters leave the machine.
    expect([...u.searchParams.keys()].sort()).toEqual(["benchmark", "city", "format", "state", "street", "zip"]);
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("leaves the ZIP out when there is none", async () => {
    const f = respond(fixture);
    await geocodeAddress({ ...addr, zip: null }, { provider: "census", fetch: f });
    const [url] = vi.mocked(f).mock.calls[0] as [string];
    expect(new URL(url).searchParams.has("zip")).toBe(false);
  });

  it("returns null on no match, HTTP 500 and a thrown fetch", async () => {
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond({ result: { addressMatches: [] } }) })).toBeNull();
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond(fixture, 500) })).toBeNull();
    const thrown = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await geocodeAddress(addr, { provider: "census", fetch: thrown })).toBeNull();
  });

  it("returns null on a timeout, a malformed body and an out-of-range coordinate", async () => {
    const timeout = vi.fn(async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }) as unknown as typeof fetch;
    expect(await geocodeAddress(addr, { provider: "census", fetch: timeout })).toBeNull();
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond("<html>not json</html>") })).toBeNull();
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond({ result: { addressMatches: [{ coordinates: { x: "a", y: 41 } }] } }) })).toBeNull();
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond({ result: null }) })).toBeNull();
    const far = { result: { addressMatches: [{ coordinates: { x: 2.35, y: 48.85 }, matchedAddress: "PARIS" }] } };
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond(far) })).toBeNull();
    const south = { result: { addressMatches: [{ coordinates: { x: -87.6, y: 10 }, matchedAddress: "SOUTH" }] } };
    expect(await geocodeAddress(addr, { provider: "census", fetch: respond(south) })).toBeNull();
  });
});
