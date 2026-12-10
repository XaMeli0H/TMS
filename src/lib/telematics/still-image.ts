// Pure rules for the road-camera still route: which links may be fetched, which answers are images,
// and the refusal reasons written to the server log (never the link, its host or query, or an error message).

export const STILL_FETCH_TIMEOUT_MS = 10_000;
export const STILL_MAX_BYTES = 5 * 1024 * 1024;

/** Raster types only: an SVG opened in its own tab would run on this origin. */
const IMAGE_TYPE = /^image\/(jpeg|png|webp|gif)$/i;
const GENERIC_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

/** Only Samsara's own hosts are fetched: samsara.com and its subdomains, over https. */
export function isSamsaraHost(link: string): boolean {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return h === "samsara.com" || h.endsWith(".samsara.com");
}

/** How many redirects the still fetch follows before it gives up. */
export const STILL_MAX_REDIRECTS = 3;

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example)$/;

/**
 * A redirect hop may leave samsara.com (its media moved behind a storage host), so the rule there is:
 * https on the default port, no credentials, a public DNS name. No IP literal, no one-label or private name.
 */
export function isPublicHttps(link: string): boolean {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "") return false;
  const h = u.hostname.toLowerCase();
  // An IPv6 literal has brackets; an IPv4 one (in any spelling the URL parser accepts) ends in a number.
  if (h.startsWith("[") || !/^[a-z0-9.-]+$/.test(h)) return false;
  const labels = h.split(".");
  if (labels.length < 2 || labels.some((l) => l === "")) return false;
  if (!/^[a-z][a-z0-9-]*$/.test(labels[labels.length - 1])) return false;
  return !PRIVATE_NAME.test(h);
}

/** Where a redirect answer points, resolved against the asking link; null when it names nothing fetchable. */
export function redirectTarget(from: string, location: string | null): string | null {
  if (!location) return null;
  let next: string;
  try {
    next = new URL(location, from).href;
  } catch {
    return null;
  }
  return isPublicHttps(next) ? next : null;
}

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

/** The image type the first bytes show (JPEG, PNG, GIF, WebP), or null. */
export function sniffImageType(b: Uint8Array): string | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (b.length >= 12 && startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b.subarray(8), [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

/** The media type of a content-type header: lower-cased, without parameters. */
export const mediaType = (header: string | null): string => (header ?? "").split(";")[0].trim().toLowerCase();

export const isRasterType = (type: string): boolean => IMAGE_TYPE.test(type);
export const isGenericType = (type: string): boolean => GENERIC_TYPES.has(type);

/** The type to serve: the upstream raster type, or for a generic one the type the bytes show; null refuses. */
export function servedType(upstreamType: string, bytes: Uint8Array): string | null {
  if (isRasterType(upstreamType)) return upstreamType;
  if (isGenericType(upstreamType)) return sniffImageType(bytes);
  return null;
}

/** Log reason for a refused upstream type: letters, digits and `/.+-` only, at most 40 characters. */
export const typeReason = (type: string): string => `type_${type.toLowerCase().replace(/[^a-z0-9/.+-]/g, "").slice(0, 40)}`;

/** Log reason for a failed fetch or body read: names and codes only, never a message. */
export function failureReason(e: unknown): string {
  const err = e as { name?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } } | null;
  const name = typeof err?.name === "string" ? err.name : "unknown";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const text = `${typeof err?.message === "string" ? err.message : ""} ${typeof err?.cause?.message === "string" ? err.cause.message : ""}`;
  if (/redirect/i.test(text)) return "redirect";
  const code = typeof err?.cause?.code === "string" ? err.cause.code : "";
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return `fetch_failed_${clean(name)}${code ? `_${clean(code)}` : ""}`;
}
