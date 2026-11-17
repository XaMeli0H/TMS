import "server-only";

import { isIP } from "node:net";
import { ActionError } from "@/lib/actions/action-error";
import { TURNSTILE_FIELD, turnstileConfig, verifyTurnstile, type FetchLike } from "./turnstile";

// The server side of the Turnstile check (src/lib/captcha/turnstile.ts holds
// the rules). Called first in signIn and requestPasswordReset, before any
// credential, limiter or account work.

/** The site key for the widget, or null when the feature is off (either key unset). Read at request time. */
export function captchaSiteKey(): string | null {
  return turnstileConfig(process.env)?.siteKey ?? null;
}

/** The visitor's address as the platform's proxy wrote it (first hop of x-forwarded-for, docs/deployment.md section 7), if it is one. */
function visitorIp(h: { get(name: string): string | null }): string | null {
  const first = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return first && first.length <= 100 && isIP(first) ? first : null;
}

const cloudflareFetch: FetchLike = (url, init) => fetch(url, { ...init, cache: "no-store" });

/**
 * Throws ActionError("captcha_failed") when Cloudflare says the check failed
 * or the form carries no token. When Cloudflare cannot answer, the attempt
 * goes on and one warning with a code is logged. Feature off: returns at once.
 * Never logs the token, the secret or the address.
 */
export async function assertCaptcha(form: FormData, h: { get(name: string): string | null }, doFetch: FetchLike = cloudflareFetch): Promise<void> {
  const config = turnstileConfig(process.env);
  if (!config) return;
  const verdict = await verifyTurnstile({ config, token: form.get(TURNSTILE_FIELD), ip: visitorIp(h), fetch: doFetch });
  if (verdict.kind === "failed") throw new ActionError("captcha_failed");
  if (verdict.kind === "skipped") console.warn("[captcha] check skipped, attempt allowed:", verdict.code);
}
