// Limits of address search and route lines, and the road-leg shape, shared by
// the server, the pure route logic and the browser (no server-only import here).

/** Characters typed before Apple is asked for address suggestions. */
export const SUGGEST_MIN_CHARS = 3;
/** Apple suggestions shown at most. */
export const SUGGEST_LIMIT = 8;
/** Points kept of a road leg's line (route_legs.line checks the same bound). */
export const LINE_MAX_POINTS = 300;

/** One road leg from Apple's directions. */
export interface RoadLeg {
  miles: number;
  /** [lat, lng] points, at most LINE_MAX_POINTS. */
  line: [number, number][];
}
