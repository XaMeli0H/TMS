// The Apple Maps lines of .env.local (scripts/env-local.mjs). Pure: takes the
// texts, returns the lines; never prints anything. When the owner's local
// files .env.apple (identifiers) and .env.apple.p8 (the private key, PEM) are
// there, the values come from them; otherwise the APPLE_MAPS_* lines already
// in .env.local are kept as they are.

export const APPLE_KEYS = ["APPLE_MAPS_TEAM_ID", "APPLE_MAPS_KEY_ID", "APPLE_MAPS_PRIVATE_KEY"];

/**
 * KEY=value lines of a dotenv text (comments and blank lines skipped, one level of quotes removed).
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnv(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/**
 * The PEM as one double-quoted dotenv value with `\n` escapes.
 * @param {string} pem
 */
export function pemAsEnvValue(pem) {
  const lines = pem.replace(/\r/g, "").trim().split("\n");
  return `"${lines.join("\\n")}"`;
}

/**
 * The APPLE_MAPS_* lines for the new .env.local.
 * @param {{ existing?: string | null; appleEnv?: string | null; p8?: string | null }} inputs
 *   existing: the current .env.local text; appleEnv: .env.apple; p8: .env.apple.p8 (both null when absent)
 * @returns {string[]}
 */
export function appleEnvLines({ existing = null, appleEnv = null, p8 = null }) {
  /** @type {Record<string, string>} */
  const kept = {};
  for (const line of (existing ?? "").split(/\r?\n/)) {
    const key = APPLE_KEYS.find((k) => line.startsWith(`${k}=`));
    if (key) kept[key] = line;
  }
  if (appleEnv != null && p8 != null && p8.includes("PRIVATE KEY")) {
    const ids = parseEnv(appleEnv);
    const team = ids.APPLE_MAPS_TEAM_ID?.trim();
    const key = ids.APPLE_MAPS_KEY_ID?.trim();
    if (team) kept.APPLE_MAPS_TEAM_ID = `APPLE_MAPS_TEAM_ID=${team}`;
    if (key) kept.APPLE_MAPS_KEY_ID = `APPLE_MAPS_KEY_ID=${key}`;
    kept.APPLE_MAPS_PRIVATE_KEY = `APPLE_MAPS_PRIVATE_KEY=${pemAsEnvValue(p8)}`;
  }
  return APPLE_KEYS.filter((k) => kept[k]).map((k) => kept[k]);
}
