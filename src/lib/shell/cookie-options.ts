import "server-only";
import { cookies } from "next/headers";
import { COOKIE } from "@/lib/auth/cookies";

// The app's own cookies, written only by server actions (src/lib/actions/shell.ts
// and src/lib/actions/platform-rooms.ts).

const YEAR = 60 * 60 * 24 * 365;

/** UI cookies (sidebar, theme) are read by nothing but the server render; not httpOnly is acceptable. */
export function cookieOptions(httpOnly: boolean) {
  return { path: "/", sameSite: "lax" as const, maxAge: YEAR, secure: process.env.NODE_ENV === "production", httpOnly };
}

/**
 * Makes `organizationId` the active room of this browser. The caller has
 * already decided the user may enter it: the room switcher (setActiveOrg) and
 * a platform admin's "Enter room" (enterRoom) both come through here. The
 * session honours the cookie only for such a room anyway (getSessionContext).
 */
export async function writeActiveRoomCookie(organizationId: string): Promise<void> {
  (await cookies()).set(COOKIE.activeOrg, organizationId, cookieOptions(true));
}
