// Screen-space clustering of truck markers for the MapLibre map (Apple Maps
// clusters on its own). Pure: points in pixels in, groups out.

export interface ScreenPoint {
  id: string;
  x: number;
  y: number;
}

export interface ScreenCluster {
  /** Members in input order; always two or more. */
  ids: string[];
  /** The members' centroid, in pixels. */
  x: number;
  y: number;
}

/**
 * Greedy distance clustering: in input order, each point not yet taken
 * gathers every other point not yet taken within `radiusPx` of it; a group of
 * two or more is a cluster, a point alone stays single. Deterministic for a
 * given input order.
 */
export function clusterPoints(points: readonly ScreenPoint[], radiusPx: number): { singles: string[]; clusters: ScreenCluster[] } {
  const taken = new Set<string>();
  const singles: string[] = [];
  const clusters: ScreenCluster[] = [];
  const r2 = radiusPx * radiusPx;
  for (const p of points) {
    if (taken.has(p.id)) continue;
    const group = points.filter((q) => !taken.has(q.id) && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= r2);
    for (const q of group) taken.add(q.id);
    if (group.length < 2) {
      singles.push(p.id);
      continue;
    }
    clusters.push({
      ids: group.map((q) => q.id),
      x: group.reduce((s, q) => s + q.x, 0) / group.length,
      y: group.reduce((s, q) => s + q.y, 0) / group.length,
    });
  }
  return { singles, clusters };
}
