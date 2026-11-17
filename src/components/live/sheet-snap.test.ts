import { clampHeight, FULL_GAP_PX, handleLabel, nextSnap, PEEK_PX, settleSnap, snapHeights } from "./sheet-snap";

describe("the live sheet's heights", () => {
  it("cycles peek, half, full on taps and names the next move", () => {
    expect(nextSnap("peek")).toBe("half");
    expect(nextSnap("half")).toBe("full");
    expect(nextSnap("full")).toBe("peek");
    expect(handleLabel("peek")).toBe("Show the list");
    expect(handleLabel("half")).toBe("Show the whole list");
    expect(handleLabel("full")).toBe("Lower the list");
  });

  it("measures the heights from the frame; a tiny frame never inverts them", () => {
    expect(snapHeights(600)).toEqual({ peek: PEEK_PX, half: 300, full: 600 - FULL_GAP_PX });
    const tiny = snapHeights(80);
    expect(tiny.peek).toBe(PEEK_PX);
    expect(tiny.half).toBeGreaterThanOrEqual(tiny.peek);
    expect(tiny.full).toBeGreaterThanOrEqual(tiny.half);
  });

  it("keeps a drag between peek and full", () => {
    expect(clampHeight(10, 600)).toBe(PEEK_PX);
    expect(clampHeight(900, 600)).toBe(600 - FULL_GAP_PX);
    expect(clampHeight(250, 600)).toBe(250);
  });

  it("settles a slow release on the nearest height", () => {
    expect(settleSnap({ height: 120, frame: 600, velocity: 0, from: "half" })).toBe("peek");
    expect(settleSnap({ height: 280, frame: 600, velocity: 0.1, from: "peek" })).toBe("half");
    expect(settleSnap({ height: 470, frame: 600, velocity: -0.1, from: "half" })).toBe("full");
  });

  it("moves a flick one height on in its direction, never past the ends", () => {
    expect(settleSnap({ height: 140, frame: 600, velocity: 1, from: "peek" })).toBe("half");
    expect(settleSnap({ height: 260, frame: 600, velocity: -1, from: "half" })).toBe("peek");
    expect(settleSnap({ height: 520, frame: 600, velocity: 2, from: "full" })).toBe("full");
    expect(settleSnap({ height: 60, frame: 600, velocity: -2, from: "peek" })).toBe("peek");
  });
});
