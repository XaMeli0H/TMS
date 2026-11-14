// The room a form was opened in (final review A-I1).
//
// The active room is one browser-wide cookie, so a tab opened in room A posts
// to whatever room the session has now. Every form that changes room data
// therefore posts the id of the room it was rendered for (ROOM_FIELD, added by
// the shared shells through <RoomField />), and every action that changes room
// data passes it to roomChanged / assertRoom right after its guard, before it
// reads anything else. The posted value is only ever compared with the
// session's room: it never chooses a room. src/lib/qa/action-guards.test.ts
// enforces the rule.
//
// Pure (no server-only import): the client reads ROOM_FIELD from here.
import { ActionError } from "@/lib/actions/action-error";

/** The hidden field (and form key) carrying the room the form was rendered for. */
export const ROOM_FIELD = "room_id";

/** The refusal code; its sentence asks for a reload. */
export const ROOM_CHANGED = "room_changed";

type HasRoom = { organization: { id: string } | null };

/** True when `posted` is the session's active room (uuid case ignored). Anything else, absence included, is false. */
export function isSessionRoom(s: HasRoom, posted: unknown): boolean {
  return typeof posted === "string" && s.organization !== null && posted.toLowerCase() === s.organization.id.toLowerCase();
}

/** Form actions: true when the form was opened in another room or does not say. The action returns its own refusal. */
export function roomChanged(s: HasRoom, form: FormData): boolean {
  return !isSessionRoom(s, form.get(ROOM_FIELD));
}

/** Actions with bound arguments: throws ActionError("room_changed") unless `roomId` is the session's room. */
export function assertRoom(s: HasRoom, roomId: unknown): void {
  if (!isSessionRoom(s, roomId)) throw new ActionError(ROOM_CHANGED);
}
