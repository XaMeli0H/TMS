// Cloudflare Turnstile on the public forms (sign-in, "Forgot password"). Pure:
// no Next, no globals; the fetch is passed in, so the tests need no network.
//
// On only when both NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY
// are set (docs/deployment.md, section 3c). Off: no script, no widget, no
// check. On: the action asks Cloudflare's siteverify before it touches any
// credential. An explicit "no" from Cloudflare refuses the attempt; Cloudflare
// unreachable, slow or answering nonsense lets the attempt through (the
// sign-in limiter still applies): an outage there must not lock the company
// out. The token and the secret are never logged.

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** The form field the widget fills with its token. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
/** siteverify gets this long before the attempt goes through without it. */
export const VERIFY_TIMEOUT_MS = 3000;
/** Cloudflare's tokens are at most 2048 characters; anything longer is not one. */
const MAX_TOKEN = 2048;

export type TurnstileConfig = { siteKey: string; secret: string };

/** Both keys, or null: the feature is off unless both are set and not blank. */
export function turnstileConfig(env: Record<string, string | undefined>): TurnstileConfig | null {
  const siteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const secret = env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  return siteKey && secret ? { siteKey, secret } : null;
}

/** Why an attempt went through unchecked; logged as a code, once per attempt. */
export type CaptchaSkip = "captcha_timeout" | "captcha_unreachable" | "captcha_bad_answer" | "captcha_cloudflare_error" | "captcha_config";

export type CaptchaVerdict =
  /** The feature is off: nothing was checked. */
  | { kind: "off" }
  | { kind: "passed" }
  /** Cloudflare said no, or there is no token to ask about: the attempt is refused. */
  | { kind: "failed"; reason: "missing_token" | "rejected" }
  /** Cloudflare could not answer: the attempt goes on, with a warning. */
  | { kind: "skipped"; code: CaptchaSkip };

export type FetchLike = (url: string, init: { method: "POST"; body: URLSearchParams; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Error codes in a siteverify answer that are our side's or Cloudflare's
 * fault, not the visitor's: the attempt goes through, and the warning names it.
 */
const CONFIG_ERRORS = new Set(["missing-input-secret", "invalid-input-secret"]);
const CLOUDFLARE_ERRORS = new Set(["internal-error"]);

export async function verifyTurnstile(input: {
  config: TurnstileConfig | null;
  token: unknown;
  /** The visitor's IP as the platform saw it, or null. Sent to Cloudflare as remoteip. */
  ip: string | null;
  fetch: FetchLike;
  timeoutMs?: number;
}): Promise<CaptchaVerdict> {
  if (!input.config) return { kind: "off" };
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!token) return { kind: "failed", reason: "missing_token" };
  if (token.length > MAX_TOKEN) return { kind: "failed", reason: "rejected" };

  const body = new URLSearchParams({ secret: input.config.secret, response: token });
  if (input.ip) body.set("remoteip", input.ip);

  // The whole exchange, answer body included, races the timer: a hung body cannot hold the sign-in.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CaptchaVerdict>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ kind: "skipped", code: "captcha_timeout" });
    }, input.timeoutMs ?? VERIFY_TIMEOUT_MS);
  });
  const ask = async (): Promise<CaptchaVerdict> => {
    try {
      const res = await input.fetch(SITEVERIFY_URL, { method: "POST", body, signal: controller.signal });
      if (!res.ok) return { kind: "skipped", code: "captcha_cloudflare_error" };
      const answer = (await res.json()) as { success?: unknown; "error-codes"?: unknown } | null;
      if (!answer || typeof answer !== "object" || typeof answer.success !== "boolean") return { kind: "skipped", code: "captcha_bad_answer" };
      if (answer.success) return { kind: "passed" };
      const codes = Array.isArray(answer["error-codes"]) ? answer["error-codes"].filter((c): c is string => typeof c === "string") : [];
      if (codes.some((c) => CONFIG_ERRORS.has(c))) return { kind: "skipped", code: "captcha_config" };
      if (codes.some((c) => CLOUDFLARE_ERRORS.has(c))) return { kind: "skipped", code: "captcha_cloudflare_error" };
      return { kind: "failed", reason: "rejected" };
    } catch {
      return { kind: "skipped", code: controller.signal.aborted ? "captcha_timeout" : "captcha_unreachable" };
    }
  };
  try {
    return await Promise.race([ask(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
