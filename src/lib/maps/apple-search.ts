// Address suggestions from Apple (Maps Server API), for the Place field of a
// load's stop. Server only; never throws to the caller.
//
// Apple facts (developer.apple.com, documentation JSON, checked 2026-12-01):
//   * GET /v1/searchAutocomplete?q&lang&limitToCountries (ISO codes, comma
//     separated) answers { results: [{ completionUrl, displayLines,
//     location, structuredAddress }] }, every field optional. completionUrl
//     is a relative "/v1/search?q=...&metadata=..." URI; a query suggestion
//     ("Warehouse / Search Nearby") has no structuredAddress. The case of the
//     resultTypeFilter values is unclear in the docs, so it is not sent: the
//     parser drops what is not an address.
//   * GET /v1/search?q&lang&limitToCountries answers { results: [Place] };
//     Place: name, coordinate { latitude, longitude }, formattedAddressLines,
//     structuredAddress { administrativeArea, administrativeAreaCode,
//     locality, postCode, thoroughfare, subThoroughfare, fullThoroughfare },
//     country, countryCode, poiCategory.
import "server-only";
import { isUsState } from "@/lib/format/us";
import { LAT_RANGE, LNG_RANGE } from "@/lib/places/model";
import { appleCall, type AppleCallOptions } from "./apple-client";
import { SUGGEST_LIMIT, SUGGEST_MIN_CHARS } from "./limits";

export { SUGGEST_LIMIT, SUGGEST_MIN_CHARS } from "./limits";

/** address: a street line; area: a city, ZIP, county or state (decision 361: it narrows the search, never a place). */
export type SuggestionKind = "address" | "area";

export interface AddressSuggestion {
  kind: SuggestionKind;
  label: string;
  detail: string;
  /** Apple's completion URI, resolved by resolveSuggestion; checked by isSuggestionRef. */
  ref: string;
}

export interface ResolvedAddress {
  /** The business name; null for a bare street address. */
  name: string | null;
  line1: string;
  city: string;
  state: string;
  zip: string | null;
  lat: number;
  lng: number;
}

const REF_MAX = 500;
const ZIP_RE = /^\d{5}(-\d{4})?$/;
const LANG = "en-US";

type Structured = {
  administrativeAreaCode?: unknown;
  locality?: unknown;
  postCode?: unknown;
  thoroughfare?: unknown;
  subThoroughfare?: unknown;
  fullThoroughfare?: unknown;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim() : null);

/** A completion URI the server may send back to Apple: a "/v1/search?..." path of at most 500 characters. */
export function isSuggestionRef(ref: unknown): ref is string {
  if (typeof ref !== "string" || ref.length > REF_MAX || !ref.startsWith("/v1/search?")) return false;
  try {
    const u = new URL(ref, "https://maps-api.apple.com");
    return u.hostname === "maps-api.apple.com" && u.pathname === "/v1/search" && !u.hash && !!u.searchParams.get("q");
  } catch {
    return false;
  }
}

/** The street line of a structured address, or null. */
function streetLine(a: Structured): string | null {
  const full = str(a.fullThoroughfare);
  if (full) return full;
  const street = str(a.thoroughfare);
  if (!street) return null;
  const num = str(a.subThoroughfare);
  return num ? `${num} ${street}` : street;
}

/** Apple's autocomplete body as suggestions: US only, addresses and areas, at most SUGGEST_LIMIT. Pure. */
export function parseAutocomplete(body: unknown): AddressSuggestion[] {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const out: AddressSuggestion[] = [];
  for (const r of results) {
    if (out.length >= SUGGEST_LIMIT) break;
    if (!r || typeof r !== "object") continue;
    const { completionUrl, displayLines, structuredAddress } = r as { completionUrl?: unknown; displayLines?: unknown; structuredAddress?: unknown };
    if (!isSuggestionRef(completionUrl) || !structuredAddress || typeof structuredAddress !== "object") continue;
    const a = structuredAddress as Structured;
    const state = str(a.administrativeAreaCode)?.toUpperCase();
    if (!state || !isUsState(state)) continue;
    const lines = Array.isArray(displayLines) ? displayLines.map(str).filter((x): x is string => !!x) : [];
    const label = lines[0] ?? streetLine(a) ?? str(a.locality);
    if (!label) continue;
    const detail = lines
      .slice(1)
      .join(", ")
      .replace(/,?\s*United States$/i, "")
      .trim();
    out.push({ kind: streetLine(a) ? "address" : "area", label, detail, ref: completionUrl });
  }
  return out;
}

/** The first place of Apple's search body as a US street address, or null. Pure. */
export function parsePlace(body: unknown): ResolvedAddress | null {
  const results = (body as { results?: unknown } | null)?.results;
  const p = Array.isArray(results) ? results[0] : null;
  if (!p || typeof p !== "object") return null;
  const { name, coordinate, structuredAddress, countryCode } = p as { name?: unknown; coordinate?: unknown; structuredAddress?: unknown; countryCode?: unknown };
  if (countryCode !== undefined && countryCode !== "US") return null;
  if (!structuredAddress || typeof structuredAddress !== "object") return null;
  const a = structuredAddress as Structured;
  const line1 = streetLine(a);
  const city = str(a.locality);
  const state = str(a.administrativeAreaCode)?.toUpperCase() ?? null;
  if (!line1 || !city || !state || !isUsState(state)) return null;
  const c = coordinate as { latitude?: unknown; longitude?: unknown } | null;
  const lat = c?.latitude;
  const lng = c?.longitude;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < LAT_RANGE.min || lat > LAT_RANGE.max || lng < LNG_RANGE.min || lng > LNG_RANGE.max) return null;
  const zip = str(a.postCode);
  const n = str(name);
  return {
    name: n && n.toLowerCase() !== line1.toLowerCase() ? n.slice(0, 200) : null,
    line1: line1.slice(0, 200),
    city: city.slice(0, 100),
    state,
    zip: zip && ZIP_RE.test(zip) ? zip : null,
    lat,
    lng,
  };
}

/** Apple's suggestions for typed text: [] below SUGGEST_MIN_CHARS, when Apple is off, or on any failure. */
export async function addressSuggestions(q: string, o: AppleCallOptions = {}): Promise<AddressSuggestion[]> {
  const text = q.replace(/\s+/g, " ").trim();
  if (text.length < SUGGEST_MIN_CHARS) return [];
  const r = await appleCall("/v1/searchAutocomplete", { q: text.slice(0, 200), limitToCountries: "US", lang: LANG }, o);
  return r.ok ? parseAutocomplete(r.body) : [];
}

/** The address behind a suggestion's ref, or null (bad ref, Apple off or failing, not a US street address). */
export async function resolveSuggestion(ref: string, o: AppleCallOptions = {}): Promise<ResolvedAddress | null> {
  if (!isSuggestionRef(ref)) return null;
  const u = new URL(ref, "https://maps-api.apple.com");
  const query = Object.fromEntries(u.searchParams);
  const r = await appleCall("/v1/search", { ...query, limitToCountries: "US", lang: LANG }, o);
  return r.ok ? parsePlace(r.body) : null;
}
