import { clusterPoints } from "./cluster";

describe("clusterPoints", () => {
  it("folds points within the radius into one cluster at their centroid; points apart stay single", () => {
    const r = clusterPoints(
      [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 30, y: 0 },
        { id: "c", x: 0, y: 30 },
        { id: "d", x: 300, y: 300 },
      ],
      40,
    );
    expect(r.singles).toEqual(["d"]);
    expect(r.clusters).toEqual([{ ids: ["a", "b", "c"], x: 10, y: 10 }]);
  });

  it("is greedy in input order: a point already taken never joins a second cluster; exactly at the radius joins", () => {
    const pts = [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 40, y: 0 },
      { id: "c", x: 80, y: 0 },
      { id: "d", x: 120, y: 0 },
    ];
    expect(clusterPoints(pts, 40).clusters.map((c) => c.ids)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(clusterPoints(pts, 39)).toEqual({ singles: ["a", "b", "c", "d"], clusters: [] });
  });

  it("nothing in, nothing out", () => {
    expect(clusterPoints([], 40)).toEqual({ singles: [], clusters: [] });
  });
});
