// @vitest-environment node
// Address suggestions and their resolution from Apple bodies (fixtures; no network).
import { generateKeyPairSync } from "node:crypto";
import autocomplete from "./fixtures/autocomplete.json";
import searchPoi from "./fixtures/search-poi.json";
import { addressSuggestions, isSuggestionRef, parseAutocomplete, parsePlace, resolveSuggestion, SUGGEST_LIMIT } from "./apple-search";
import { resetAppleClientState } from "./apple-client";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ENV = { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

function fakeApple(body: unknown) {
  const urls: URL[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname === "/v1/token") return Response.json({ accessToken: "a", expiresInSeconds: 1800 });
    return Response.json(body);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, urls };
}

beforeEach(() => resetAppleClientState());

const street = (n: number) => ({ ...autocomplete.results[0], displayLines: [`${n} Main St`, "Dallas, TX  75201, United States"] });

describe("parseAutocomplete", () => {
  const got = parseAutocomplete(autocomplete);
  it("a street address is kind address", () => {
    expect(got[0]).toEqual({ kind: "address", label: "4500 Amon Carter Blvd", detail: "Fort Worth, TX 76155", ref: "/v1/search?q=4500%20Amon%20Carter%20Blvd&metadata=AAA1" });
  });
  it("a city and a ZIP are kind area", () => {
    expect(got[1]).toMatchObject({ kind: "area", label: "Dallas, TX" });
    expect(got[2]).toMatchObject({ kind: "area", label: "75261" });
  });
  it("drops a Canadian result and a query suggestion", () => {
    expect(got).toHaveLength(3);
    expect(got.some((s) => s.label.includes("Queen"))).toBe(false);
  });
  it("cuts more than 8 to 8", () => {
    expect(parseAutocomplete({ results: Array.from({ length: 12 }, (_, i) => street(i + 1)) })).toHaveLength(SUGGEST_LIMIT);
    expect(SUGGEST_LIMIT).toBe(8);
  });
  it("an odd body gives no suggestions", () => {
    expect(parseAutocomplete(null)).toEqual([]);
    expect(parseAutocomplete({ results: "x" })).toEqual([]);
  });
});

describe("parsePlace", () => {
  const poi = searchPoi.results[0];
  it("a warehouse with a name gives its name", () => {
    expect(parsePlace(searchPoi)).toEqual({ name: "Acme Cold Storage", line1: "4500 Amon Carter Blvd", city: "Fort Worth", state: "TX", zip: "76155", lat: 32.831234, lng: -97.046111 });
  });
  it("a bare street gives name null", () => {
    expect(parsePlace({ results: [{ ...poi, name: "4500 Amon Carter Blvd" }] })?.name).toBeNull();
  });
  it("a city-only result gives null", () => {
    expect(parsePlace({ results: [{ ...poi, name: "Dallas", structuredAddress: { administrativeAreaCode: "TX", locality: "Dallas" } }] })).toBeNull();
  });
  it("a bad ZIP gives zip null", () => {
    expect(parsePlace({ results: [{ ...poi, structuredAddress: { ...poi.structuredAddress, postCode: "7615" } }] })?.zip).toBeNull();
  });
  it("outside the US, a bad state or coordinates out of bounds give null", () => {
    expect(parsePlace({ results: [{ ...poi, countryCode: "CA" }] })).toBeNull();
    expect(parsePlace({ results: [{ ...poi, structuredAddress: { ...poi.structuredAddress, administrativeAreaCode: "ON" } }] })).toBeNull();
    expect(parsePlace({ results: [{ ...poi, coordinate: { latitude: 10, longitude: -97 } }] })).toBeNull();
  });
});

describe("refs and calls", () => {
  it("isSuggestionRef takes only a /v1/search path of at most 500 characters", () => {
    expect(isSuggestionRef("/v1/search?q=x&metadata=AAA")).toBe(true);
    expect(isSuggestionRef("https://evil.example.com/v1/search?q=x")).toBe(false);
    expect(isSuggestionRef("/v1/directions?origin=1")).toBe(false);
    expect(isSuggestionRef(`/v1/search?q=${"x".repeat(500)}`)).toBe(false);
    expect(isSuggestionRef(42)).toBe(false);
  });
  it("addressSuggestions asks for US results and skips short text", async () => {
    const f = fakeApple(autocomplete);
    expect(await addressSuggestions("45", { fetch: f.fetch, env: ENV })).toEqual([]);
    expect(f.urls).toHaveLength(0);
    const got = await addressSuggestions("4500 amon", { fetch: f.fetch, env: ENV });
    expect(got).toHaveLength(3);
    const call = f.urls.find((u) => u.pathname === "/v1/searchAutocomplete")!;
    expect(call.searchParams.get("limitToCountries")).toBe("US");
    expect(call.searchParams.get("q")).toBe("4500 amon");
  });
  it("addressSuggestions is empty when Apple is off", async () => {
    const f = fakeApple(autocomplete);
    expect(await addressSuggestions("4500 amon", { fetch: f.fetch, env: {} })).toEqual([]);
  });
  it("resolveSuggestion searches the ref's query and parses the place", async () => {
    const f = fakeApple(searchPoi);
    const got = await resolveSuggestion("/v1/search?q=4500%20Amon%20Carter%20Blvd&metadata=AAA1", { fetch: f.fetch, env: ENV });
    expect(got?.name).toBe("Acme Cold Storage");
    const call = f.urls.find((u) => u.pathname === "/v1/search")!;
    expect(call.searchParams.get("metadata")).toBe("AAA1");
    expect(call.searchParams.get("q")).toBe("4500 Amon Carter Blvd");
    expect(await resolveSuggestion("https://evil.example.com/x", { fetch: f.fetch, env: ENV })).toBeNull();
  });
});
