// Validation and decisions behind the shell actions (src/lib/actions/shell.ts).
// Pure, so the rules are tested without a request.
import type { SessionContext } from "@/lib/auth/session";
import { isUsTimezone } from "@/lib/format/datetime";
import type { ThemeChoice } from "@/lib/theme/theme";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

export function parseNavMode(v: unknown): "full" | "rail" | null {
  return v === "full" || v === "rail" ? v : null;
}

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === "system" || v === "light" || v === "dark";
}

/** A personal zone as posted: one of US_TIMEZONES; null or "" = "Same as company"; undefined = refused. */
export function parseTimezoneChoice(v: unknown): string | null | undefined {
  if (v === null || v === "") return null;
  return isUsTimezone(v) ? v : undefined;
}

/**
 * May the user make `id` the active room?
 *   "ok"        an own active membership in a live room, or (admin) a live room found by the lookup;
 *   "lookup"    a platform admin asks for a room he is not in: load it and ask again with `room`;
 *   "forbidden" anything else; "invalid" a malformed id.
 */
export function roomVerdict(
  s: Pick<SessionContext, "memberships" | "isPlatformAdmin">,
  id: unknown,
  room?: { id: string; archived_at: string | null } | null,
): "ok" | "lookup" | "forbidden" | "invalid" {
  if (!isUuid(id)) return "invalid";
  const own = s.memberships.find((m) => m.organization.id === id);
  if (own) return own.member.is_active && own.organization.archived_at === null ? "ok" : "forbidden";
  if (!s.isPlatformAdmin) return "forbidden";
  if (room === undefined) return "lookup";
  return room !== null && room.id === id && room.archived_at === null ? "ok" : "forbidden";
}

// C0 and C1 controls, the Arabic letter mark, LRM/RLM, the embeddings and
// overrides (U+202A–U+202E) and the isolates (U+2066–U+2069): they let a name
// reorder the text around it in other people's screens.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;

/** A display name as stored: unsafe characters removed, whitespace collapsed and trimmed. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\t\n\r]/g, " ").replace(UNSAFE, "").replace(/\s+/g, " ").trim();
}
