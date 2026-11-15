// Lane packing for one driver's row on the Planner board (Phase 9): bars that
// overlap go on separate lanes, so neither hides the other. Pure.

/**
 * Each item gets the first lane whose last bar has ended by the item's start
 * (a bar may start exactly where another ends); a new lane when none has.
 * Items are taken by start, then the longer first, then by `key` (stable on
 * every render). Returns the items in that order with their lane, and the
 * number of lanes (0 for no items).
 */
export function packLanes<T extends { from: number; to: number }>(items: readonly T[], key: (item: T) => string): { items: (T & { lane: number })[]; lanes: number } {
  const ordered = [...items].sort((a, b) => a.from - b.from || b.to - a.to || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  const ends: number[] = [];
  const out = ordered.map((item) => {
    let lane = ends.findIndex((end) => end <= item.from);
    if (lane < 0) {
      lane = ends.length;
      ends.push(item.to);
    } else {
      ends[lane] = item.to;
    }
    return { ...item, lane };
  });
  return { items: out, lanes: ends.length };
}
