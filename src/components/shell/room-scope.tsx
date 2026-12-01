"use client";

import { createContext, useContext, type ReactNode } from "react";
import { ROOM_FIELD } from "@/lib/auth/room";

// The room the screen was rendered for (final review A-I1). The app layout
// provides the session's active room; forms post it (RoomIdField, added by
// the shared shells) and argument-only actions receive it (useRoomId), and the
// server compares it with the session's room (src/lib/auth/room.ts). A tab
// left open in another room therefore posts the old room and is refused with
// room_changed. Not a secret, and never used to choose a room.

const RoomContext = createContext<string | null>(null);
const ZoneContext = createContext<string | null>(null);

/** `zone`: the session's display time zone (the user's own, else the room's), for "today" on the client. */
export function RoomScope({ roomId, zone = null, children }: { roomId: string | null; zone?: string | null; children: ReactNode }) {
  return (
    <RoomContext.Provider value={roomId}>
      <ZoneContext.Provider value={zone}>{children}</ZoneContext.Provider>
    </RoomContext.Provider>
  );
}

/** The session's display time zone; null outside the app shell. */
export function useDisplayZone(): string | null {
  return useContext(ZoneContext);
}

/** The room this screen was rendered for; "" outside a room (the server then refuses). */
export function useRoomId(): string {
  return useContext(RoomContext) ?? "";
}

/** The hidden field every form that changes room data posts. */
export function RoomIdField() {
  return <input type="hidden" name={ROOM_FIELD} value={useRoomId()} />;
}
