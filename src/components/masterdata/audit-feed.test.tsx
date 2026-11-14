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
  it("keeps the label's own case after the first word (R minor)", () => {
    expect(changeLines({ vin: { from: null, to: "X" }, external_vehicle_id: { from: null, to: "1" } }, TRUCK_FIELDS)).toEqual(["Changed VIN, telematics vehicle ID"]);
  });
  it("humanises fields without labels", () => {
    expect(changeLines({ payment_terms_days: { from: 30, to: 45 } })).toEqual(["Changed payment terms days"]);
  });
});
