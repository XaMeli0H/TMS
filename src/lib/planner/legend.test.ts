import { plannerLegend } from "./legend";

describe("plannerLegend (colleague point 6)", () => {
  it("lists the ten driver statuses in order; delivered is the muted bar", () => {
    expect(plannerLegend()).toEqual([
      { tone: "ok", label: "Available" },
      { tone: "blue", label: "Booked" },
      { tone: "violet", label: "Dispatched" },
      { tone: "warn", label: "At pickup" },
      { tone: "orange", label: "Loaded" },
      { tone: "teal", label: "In transit" },
      { tone: "pink", label: "At delivery" },
      { tone: "muted", label: "Delivered" },
      { tone: "bad", label: "Out of service" },
      { tone: "idle", label: "Home time" },
    ]);
  });
});
