import { plannerLegend } from "./legend";

describe("plannerLegend (fix wave 1115, item 10a)", () => {
  it("names each bar tone with the loads list's statuses, in their order; delivered is the muted bar", () => {
    expect(plannerLegend()).toEqual([
      { tone: "blue", label: "Assigned, en route to shipper" },
      { tone: "warn", label: "At shipper" },
      { tone: "ok", label: "Loaded, en route to receiver" },
      { tone: "teal", label: "At receiver" },
      { tone: "muted", label: "Delivered" },
    ]);
  });
});
