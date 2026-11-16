// Email through the Resend HTTP API (POST https://api.resend.com/emails). Server
// only. Used for one thing: the app's own one-time invite and reset links
// (./link-messages.ts builds the messages, ./link-email.ts sends them); Supabase Auth sends no
// email (docs/deployment.md, sections 2 and 9). Nothing here throws to the
// caller and nothing pretends success: the answer is { sent: true } only for
// a 2xx from Resend. Logs carry a status or an error name only: never the
// recipient, the message, a link or the key. Only the fixed host below is
// ever called.
import "server-only";

export const RESEND_URL = "https://api.resend.com/emails";
export const SEND_TIMEOUT_MS = 5000;

export type EmailMessage = { to: string; subject: string; text: string; html: string };

export type SendResult = { sent: true } | { sent: false; reason: "not_configured" | "refused" | "unavailable" };

type Env = Record<string, string | undefined>;

function config(env: Env): { key: string; from: string } | null {
  const key = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  return key && from ? { key, from } : null;
}

/** Both RESEND_API_KEY and EMAIL_FROM are set (non-blank). */
export function emailConfigured(env: Env = process.env): boolean {
  return config(env) !== null;
}

/**
 * Sends one message. Not configured: nothing is called. A 4xx other than 429
 * is "refused" (bad key, unverified sender domain, bad address); a 429, a 5xx,
 * a timeout or a network error is "unavailable".
 */
export async function sendEmail(
  msg: EmailMessage,
  deps: { fetch?: typeof fetch; env?: Env; timeoutMs?: number } = {},
): Promise<SendResult> {
  const cfg = config(deps.env ?? process.env);
  if (!cfg) return { sent: false, reason: "not_configured" };
  const doFetch = deps.fetch ?? fetch;
  try {
    const res = await doFetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: cfg.from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? SEND_TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.ok) return { sent: true };
    console.error("[email] send refused: status", res.status);
    return { sent: false, reason: res.status >= 400 && res.status < 500 && res.status !== 429 ? "refused" : "unavailable" };
  } catch (e) {
    console.error("[email] send failed:", e instanceof Error ? e.name : "unknown");
    return { sent: false, reason: "unavailable" };
  }
}
