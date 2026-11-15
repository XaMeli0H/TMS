import { barFace, barPx, MIN_BAR_IS_CLICKABLE, MIN_BAR_PX, MIN_DAY_PX, numberTail } from "./bar-face";
import { packLanes } from "./lanes";
import { MIN_BAR_DAYS, placeOnWeek } from "./span";
import { plannerWeek } from "./week";

const N = "2611-00013";

describe("numberTail", () => {
  it("is the part after the last dash, or the whole number", () => {
    expect(numberTail(N)).toBe("00013");
    expect(numberTail("PLN-50101-B")).toBe("B");
    expect(numberTail("261100013")).toBe("261100013");
    expect(numberTail("2611-")).toBe("2611-");
  });
});

describe("barFace", () => {
  it("sizes from the narrowest board: a day is (960 − 208) / 7 px", () => {
    expect(MIN_DAY_PX).toBeCloseTo(107.43, 2);
  });

  it("shows the whole number from about 0.92 of a day, one hint pushing it to about a day", () => {
    expect(barFace(N, 2, 0)).toEqual({ mode: "full", text: N });
    expect(barFace(N, 0.92, 0)).toEqual({ mode: "full", text: N });
    expect(barFace(N, 0.9, 0).mode).toBe("tail");
    expect(barFace(N, 1, 1).mode).toBe("tail");
    expect(barFace(N, 1.01, 1)).toEqual({ mode: "full", text: N });
    expect(barFace(N, 1.11, 2)).toEqual({ mode: "full", text: N });
  });

  it("shows the number's tail on a short bar: five characters at half a day, fewer behind a hint", () => {
    expect(barFace(N, MIN_BAR_DAYS, 0)).toEqual({ mode: "tail", text: "00013" });
    expect(barFace(N, MIN_BAR_DAYS, 1)).toEqual({ mode: "tail", text: "013" });
    expect(barFace("2611-7", MIN_BAR_DAYS, 1)).toEqual({ mode: "tail", text: "7" });
  });

  it("shows nothing but its tone when even three characters do not fit", () => {
    expect(barFace(N, 0.4, 1)).toEqual({ mode: "none", text: "" });
    expect(barFace(N, MIN_BAR_DAYS, 2)).toEqual({ mode: "none", text: "" });
    expect(barFace(N, 0.1, 0)).toEqual({ mode: "none", text: "" });
  });

  it("never shows a text wider than the bar", () => {
    for (let days = 0.05; days <= 7; days += 0.05) {
      for (const hints of [0, 1, 2]) {
        const f = barFace(N, days, hints);
        if (f.mode === "none") continue;
        const pad = f.mode === "full" ? 16 : 8;
        expect(f.text.length * 7.5 + pad + 3 + hints * 10, `${days} ${hints}`).toBeLessThanOrEqual(barPx(days) + 1e-9);
      }
    }
  });
});

describe("the minimum bar", () => {
  const B = plannerWeek("2026-11-16", "2026-11-18", "America/Chicago").boundaries;
  const at = (day: number, hour: number) => Date.parse("2026-11-16T06:00:00Z") + (day * 24 + hour) * 3_600_000;

  it("is a clickable target of at least 24px on the narrowest board", () => {
    expect(MIN_BAR_PX).toBe(24);
    expect(MIN_BAR_IS_CLICKABLE).toBe(true);
    expect(barPx(MIN_BAR_DAYS)).toBeGreaterThanOrEqual(MIN_BAR_PX);
  });

  it("is packed at its drawn width, so a same-day load never overlaps its lane neighbour", () => {
    // A 30-minute stop at 08:00 Wednesday and a load from 09:00: drawn widths overlap, so two lanes.
    const point = placeOnWeek({ start: at(2, 8), end: at(2, 8.5) }, B)!;
    const next = placeOnWeek({ start: at(2, 9), end: at(3, 9) }, B)!;
    expect(point.to - point.from).toBe(MIN_BAR_DAYS);
    const r = packLanes(
      [
        { id: "point", ...point },
        { id: "next", ...next },
      ],
      (b) => b.id,
    );
    expect(r.lanes).toBe(2);
    // Twelve hours later the drawn bar has ended: one lane.
    const later = placeOnWeek({ start: at(2, 20), end: at(3, 9) }, B)!;
    expect(
      packLanes(
        [
          { id: "point", ...point },
          { id: "later", ...later },
        ],
        (b) => b.id,
      ).lanes,
    ).toBe(1);
  });
});
