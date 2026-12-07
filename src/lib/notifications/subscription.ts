// Checks on what a browser sends for push (Task 5): its subscription and the
// muted kinds. Pure: used by src/lib/actions/push.ts and its tests.
import { NOTIFICATION_KINDS, type NotificationKind } from "./kinds";

const MAX_ENDPOINT = 2000;
const MAX_KEY = 200;

export type ParsedSubscription = { endpoint: string; p256dh: string; auth: string };

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/**
 * The push services browsers use (Chrome and Edge on FCM, Firefox, Safari and
 * iOS, Windows). The server posts to a stored endpoint, so any other host is
 * refused: a user could otherwise make it call an internal address.
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"] as const;

/** https, default port, no userinfo, and a push service host or one of its subdomains. */
export function isPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "") return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
}

/** A PushSubscription's toJSON(): an https endpoint of a push service and both keys, else null. */
export function parseSubscription(json: unknown): ParsedSubscription | null {
  if (typeof json !== "object" || json === null) return null;
  const o = json as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = str(o.endpoint, MAX_ENDPOINT);
  if (endpoint === null || !isPushEndpoint(endpoint)) return null;
  const p256dh = str(o.keys?.p256dh, MAX_KEY);
  const auth = str(o.keys?.auth, MAX_KEY);
  return p256dh === null || auth === null ? null : { endpoint, p256dh, auth };
}

const isKind = (k: unknown): k is NotificationKind => typeof k === "string" && Object.hasOwn(NOTIFICATION_KINDS, k);

/** Known kinds, each once; null when the list holds anything else. */
export function parseMutedKinds(v: unknown): NotificationKind[] | null {
  if (!Array.isArray(v) || !v.every(isKind)) return null;
  return [...new Set(v)];
}
