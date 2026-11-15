// Address → coordinates (spec 10а.1), behind one seam. The provider comes from
// TMS_GEOCODER: "none" (the default) never sends anything anywhere; "census"
// asks the free US Census Bureau geocoder. A facility's address leaves the
// machine only when the owner has switched the provider on.
//
// The request carries the four address fields and two fixed parameters, nothing
// about the room or the user; neither the address nor the answer is logged.
// Any failure (no match, non-200, a malformed body, a coordinate outside the
// bounds the form accepts, a timeout, a thrown fetch) gives null.
import { LAT_RANGE, LNG_RANGE } from "./model";

export type GeocoderProvider = "none" | "census";

export interface GeocodeAddress {
  line1: string;
  city: string;
  state: string;
  zip: string | null;
}

export interface GeocodeResult {
  lat: number;
  lng: number;
  matchedAddress: string;
}

/** Fixed endpoint: never taken from input or the environment. */
const CENSUS_URL = "https://geocoding.geo.census.gov/geocoder/locations/address";
const TIMEOUT_MS = 5000;

/** "census" only when TMS_GEOCODER is exactly "census"; anything else is "none". */
export function geocoderProvider(env: Record<string, string | undefined> = process.env): GeocoderProvider {
  return env.TMS_GEOCODER === "census" ? "census" : "none";
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The first match of a Census answer, or null if the body is not the expected shape or the point is out of bounds. */
function firstCensusMatch(body: unknown): GeocodeResult | null {
  if (typeof body !== "object" || body === null) return null;
  const result = (body as { result?: unknown }).result;
  if (typeof result !== "object" || result === null) return null;
  const matches = (result as { addressMatches?: unknown }).addressMatches;
  if (!Array.isArray(matches) || matches.length === 0) return null;
  const m = matches[0] as { coordinates?: { x?: unknown; y?: unknown }; matchedAddress?: unknown } | null;
  if (typeof m !== "object" || m === null || typeof m.coordinates !== "object" || m.coordinates === null) return null;
  const { x, y } = m.coordinates;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const lat = round6(y);
  const lng = round6(x);
  if (lat < LAT_RANGE.min || lat > LAT_RANGE.max || lng < LNG_RANGE.min || lng > LNG_RANGE.max) return null;
  return { lat, lng, matchedAddress: typeof m.matchedAddress === "string" ? m.matchedAddress : "" };
}

/** Coordinates of an address from the configured provider; null when the provider is off or anything fails. */
export async function geocodeAddress(a: GeocodeAddress, opts: { provider?: GeocoderProvider; fetch?: typeof fetch } = {}): Promise<GeocodeResult | null> {
  const provider = opts.provider ?? geocoderProvider();
  if (provider !== "census") return null;
  const doFetch = opts.fetch ?? fetch;

  const q = new URLSearchParams({ street: a.line1, city: a.city, state: a.state });
  if (a.zip) q.set("zip", a.zip);
  q.set("benchmark", "Public_AR_Current");
  q.set("format", "json");

  try {
    const res = await doFetch(`${CENSUS_URL}?${q.toString()}`, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status !== 200) return null;
    return firstCensusMatch(await res.json());
  } catch {
    return null;
  }
}
