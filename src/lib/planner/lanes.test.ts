import { packLanes } from "./lanes";

const key = (b: { id: string }) => b.id;
const lanesOf = (r: ReturnType<typeof packLanes<{ id: string; from: number; to: number }>>) => Object.fromEntries(r.items.map((b) => [b.id, b.lane]));

describe("packLanes", () => {
  it("is empty for no bars", () => {
    expect(packLanes([], key)).toEqual({ items: [], lanes: 0 });
  });

  it("keeps bars that do not overlap on one lane, also when one starts where the other ends", () => {
    const r = packLanes(
      [
        { id: "b", from: 2, to: 3 },
        { id: "a", from: 0, to: 2 },
        { id: "c", from: 4.5, to: 6 },
      ],
      key,
    );
    expect(r.lanes).toBe(1);
    expect(r.items.map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(lanesOf(r)).toEqual({ a: 0, b: 0, c: 0 });
  });

  it("stacks an overlapping pair and reuses a freed lane", () => {
    const r = packLanes(
      [
        { id: "a", from: 0, to: 1.6 },
        { id: "b", from: 1.3, to: 2.5 },
        { id: "c", from: 1.7, to: 3 },
        { id: "d", from: 2.6, to: 4 },
      ],
      key,
    );
    expect(r.lanes).toBe(2);
    expect(lanesOf(r)).toEqual({ a: 0, b: 1, c: 0, d: 1 });
  });

  it("needs three lanes for three bars over one moment", () => {
    const r = packLanes(
      [
        { id: "a", from: 1, to: 3 },
        { id: "b", from: 1.5, to: 2 },
        { id: "c", from: 1.9, to: 5 },
      ],
      key,
    );
    expect(r.lanes).toBe(3);
    expect(lanesOf(r)).toEqual({ a: 0, b: 1, c: 2 });
  });

  it("orders equal starts longest first, then by key, the same on every call", () => {
    const bars = [
      { id: "z", from: 1, to: 2 },
      { id: "y", from: 1, to: 4 },
      { id: "x", from: 1, to: 2 },
    ];
    const one = packLanes(bars, key);
    expect(one.items.map((b) => `${b.id}${b.lane}`)).toEqual(["y0", "x1", "z2"]);
    expect(packLanes([...bars].reverse(), key)).toEqual(one);
    expect(bars.map((b) => b.id)).toEqual(["z", "y", "x"]); // the input is not reordered
  });
});
