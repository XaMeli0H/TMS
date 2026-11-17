// Events between the live screen's client islands.

/** Dispatched on `window` by AutoRefresh after each refresh it starts; the map retries a failed base map on it. */
export const LIVE_REFRESH_EVENT = "tms:live-refresh";

/**
 * Dispatched on `window` by the phone's list sheet (live-sheet.tsx) when a load is chosen in the
 * list: the map centres on that load's truck. Only a phone sends it, so a desktop view never moves.
 */
export const LIVE_FOCUS_EVENT = "tms:live-focus";
export type LiveFocusDetail = { loadId: string };
