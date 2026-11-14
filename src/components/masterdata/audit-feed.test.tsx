import { TRUCK_FIELDS } from "@/lib/trucks/model";
import { changeLines } from "./audit-feed";

describe("changeLines", () => {
  it("names enum changes with their labels and lists other fields", () => {
    expect(changeLines({ status: { from: "active", to: "needs_repair" } }, TRUCK_FIELDS)).toEqual(["Changed status from Active to Needs repair"]);
    expect(changeLines({ status: { from: "active", to: "on_hold" }, odometer_mi: { from: 1, to: 2 }, notes: { from: null, to: "x" } }, TRUCK_FIELDS)).toEqual([
      "Changed status from Active to On hold",
      "Changed odometer, notes",
    ]);
  });
  it("humanises fields without labels", () => {
    expect(changeLines({ payment_terms_days: { from: 30, to: 45 } })).toEqual(["Changed payment terms days"]);
  });
});
