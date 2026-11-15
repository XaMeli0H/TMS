// May this session set a password without knowing the current one?
//
// Only right after an invite or recovery link: the JWT's `amr` claim (read with
// getClaims()) must hold an otp, invite or recovery entry no older than ten
// minutes. A session that signed in with a password, or a link session that has
// aged, may not: otherwise anyone holding a borrowed session could lock the
// owner out. Pure: claims and the current time in, a decision out.

export const LINK_SESSION_MAX_AGE_S = 10 * 60;
const LINK_METHODS = new Set(["otp", "invite", "recovery"]);
/** Small clock skew between Auth and this server is tolerated, a future timestamp is not. */
const SKEW_S = 30;

export function isFreshLinkSession(claims: unknown, nowS: number, maxAgeS = LINK_SESSION_MAX_AGE_S): boolean {
  if (typeof claims !== "object" || claims === null) return false;
  const amr = (claims as { amr?: unknown }).amr;
  if (!Array.isArray(amr)) return false;
  return amr.some((e) => {
    if (typeof e !== "object" || e === null) return false;
    const { method, timestamp } = e as { method?: unknown; timestamp?: unknown };
    if (typeof method !== "string" || !LINK_METHODS.has(method)) return false;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return false;
    const age = nowS - timestamp;
    return age >= -SKEW_S && age <= maxAgeS;
  });
}
