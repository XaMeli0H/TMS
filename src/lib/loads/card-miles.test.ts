// The card's miles lines (spec 2026-12-01, "Where numbers show"): pure.
import { cardMiles } from "./card-miles";

const base = { loaded_mi: 1240, empty_mi: 85, loaded_mi_estimated: true, empty_mi_estimated: true, actual_loaded_mi: null, actual_empty_mi: null };
const RATE = 298_840; // $2,988.40: $2.41 a loaded mile over 1,240

describe("cardMiles", () => {
  it("an estimated load: planned miles and RPM marked est.", () => {
    expect(cardMiles(base, RATE)).toEqual({ planned: "Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi", actual: null, rpm: "RPM $2.41 loaded · $2.26 all-mile (est.)" });
  });

  it("an actual load: the actual line and RPM on actual miles", () => {
    expect(cardMiles({ ...base, actual_loaded_mi: 1262, actual_empty_mi: 91 }, RATE)).toEqual({
      planned: "Loaded 1,240 mi est. · Empty 85 mi est. · Total 1,325 mi",
      actual: "Actual 1,262 + 91 = 1,353 mi",
      rpm: "RPM $2.37 loaded · $2.21 all-mile (actual)",
    });
  });

  it("a missing actual part shows a dash, and so does the total", () => {
    expect(cardMiles({ ...base, loaded_mi_estimated: false, empty_mi: null, actual_loaded_mi: 1262 }, RATE)).toMatchObject({ planned: "Loaded 1,240 mi · Empty — · Total 1,240 mi", actual: "Actual 1,262 + — = — mi" });
  });

  it("no miles, no rate: no lines", () => {
    expect(cardMiles({ ...base, loaded_mi: null, empty_mi: null }, RATE)).toEqual({ planned: null, actual: null, rpm: null });
    expect(cardMiles(base, 0).rpm).toBeNull();
  });
});
