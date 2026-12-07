// Web Push (spec B "Push"). Server only. `web-push` signs with the VAPID key
// and encrypts the payload to the standard. The payload is a title, a short
// body and a link: the rules never put amounts or people's names in them.
// Never throws; the caller archives `gone` subscriptions and counts `failed`.
import "server-only";
import { sendNotification } from "web-push";

export type PushSub = { id: string; endpoint: string; p256dh: string; auth: string };
export type PushPayload = { title: string; body: string; url: string };
type Env = Partial<Record<string, string | undefined>>;
type Send = (sub: PushSub, text: string) => Promise<unknown>;

/** Push services take about 4 KB; the encrypted payload must stay well under. */
export const MAX_PAYLOAD_BYTES = 3000;
const TTL_S = 3600;

const set = (v: string | undefined) => typeof v === "string" && v.trim() !== "";

export function pushConfigured(env: Env = process.env): boolean {
  return set(env.VAPID_PUBLIC_KEY) && set(env.VAPID_PRIVATE_KEY) && set(env.VAPID_SUBJECT);
}

/** The public key the browser subscribes with, or null when push is off. */
export function vapidPublicKey(env: Env = process.env): string | null {
  return pushConfigured(env) ? env.VAPID_PUBLIC_KEY!.trim() : null;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The JSON sent, cut to MAX_PAYLOAD_BYTES: the body first, then the title, each ending in "…". */
export function cutPayload(p: PushPayload): string {
  let { title, body } = p;
  const json = () => JSON.stringify({ title, body, url: p.url });
  while (bytes(json()) > MAX_PAYLOAD_BYTES && body.length > 1) body = `${[...body].slice(0, Math.floor([...body].length * 0.8)).join("")}…`;
  while (bytes(json()) > MAX_PAYLOAD_BYTES && title.length > 1) title = `${[...title].slice(0, Math.floor([...title].length * 0.8)).join("")}…`;
  return json();
}

function realSend(env: Env): Send {
  const vapidDetails = { subject: env.VAPID_SUBJECT!.trim(), publicKey: env.VAPID_PUBLIC_KEY!.trim(), privateKey: env.VAPID_PRIVATE_KEY!.trim() };
  return (sub, text) =>
    sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, text, { TTL: TTL_S, urgency: "high", vapidDetails, timeout: 5000 });
}

/** Sends one payload to every subscription: who took it, whose endpoint is gone (404/410), who failed otherwise. */
export async function sendPush(subs: readonly PushSub[], payload: PushPayload, o: { env?: Env; send?: Send } = {}): Promise<{ sent: string[]; gone: string[]; failed: string[] }> {
  const env = o.env ?? process.env;
  const out = { sent: [] as string[], gone: [] as string[], failed: [] as string[] };
  if (!pushConfigured(env) || subs.length === 0) return out;
  const send = o.send ?? realSend(env);
  const text = cutPayload(payload);
  await Promise.all(
    subs.map(async (s) => {
      try {
        await send(s, text);
        out.sent.push(s.id);
      } catch (e) {
        const status = (e as { statusCode?: unknown } | null)?.statusCode;
        (status === 404 || status === 410 ? out.gone : out.failed).push(s.id);
      }
    }),
  );
  for (const k of ["sent", "gone", "failed"] as const) out[k].sort();
  return out;
}
