import { describe, expect, it } from "vitest";
import { formatSpeedReport, summarize, type SpeedRun } from "./speed";

describe("summarize", () => {
  it("gives the median, the fastest and the slowest, rounded to whole ms", () => {
    expect(summarize([30.4, 10.2, 20.6])).toEqual({ median: 21, min: 10, max: 30, count: 3 });
  });

  it("takes the mean of the two middle values for an even count", () => {
    expect(summarize([10, 40, 20, 30])).toEqual({ median: 25, min: 10, max: 40, count: 4 });
  });

  it("leaves out samples that failed (null) and says so by the count", () => {
    expect(summarize([null, 12, null])).toEqual({ median: 12, min: 12, max: 12, count: 1 });
  });

  it("returns null when nothing was measured", () => {
    expect(summarize([null, null])).toBeNull();
    expect(summarize([])).toBeNull();
  });
});

describe("formatSpeedReport", () => {
  const run: SpeedRun = {
    at: "2026-12-10T10:00:00.000Z",
    rounds: 2,
    region: "iad1",
    alg: "ES256",
    coldRounds: 1,
    rows: [
      { label: "Empty request", total: [120, 100], server: [1, 1] },
      { label: "Sign-in check", total: [300, 280], server: [180, 170] },
      { label: "Loads page", total: [null, 900], server: [] },
    ],
    errors: ["Loads page: status 500"],
  };

  it("is plain text the owner can paste: setup line, one line per measure, the errors", () => {
    const text = formatSpeedReport(run);
    expect(text.split("\n")).toEqual([
      "Speed check 2026-12-10T10:00:00.000Z · 2 rounds · server iad1 · sign-in ES256 · cold starts 1",
      "Empty request: total median 110 ms (100–120), server 1 ms, road 109 ms",
      "Sign-in check: total median 290 ms (280–300), server 175 ms, road 115 ms",
      "Loads page: total median 900 ms (900–900), 1 of 2 measured",
      "Error: Loads page: status 500",
    ]);
  });
});
