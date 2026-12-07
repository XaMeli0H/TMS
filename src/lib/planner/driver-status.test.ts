import { DRIVER_BOARD_STATUSES, driverBoardStatus, locationText, type DriverBoardState } from "./driver-status";

const TZ = "America/Chicago";
const TODAY = "2026-12-08";

function s(over: Partial<DriverBoardState> = {}): DriverBoardState {
  return {
    driver_id: "d1", truck_id: "t1", truck_status: "active", truck_in_repair: false,
    current_load_id: null, current_load_status: null, last_delivered_at: null,
    home_starts_on: null, home_ends_on: null, location_label: null, located_at: null,
    ...over,
  };
}

describe("driverBoardStatus", () => {
  it("is available with nothing going on", () => {
    expect(driverBoardStatus(s(), TODAY, TZ)).toBe("available");
  });
  it("is home time on a period day, ahead of out of service", () => {
    expect(driverBoardStatus(s({ home_starts_on: "2026-12-07", home_ends_on: "2026-12-08", truck_status: "out_of_service" }), TODAY, TZ)).toBe("home_time");
  });
  it("is available the day after a period ends", () => {
    expect(driverBoardStatus(s({ home_starts_on: "2026-12-05", home_ends_on: "2026-12-07" }), TODAY, TZ)).toBe("available");
  });
  it("is out of service for a blocking truck status or an open repair", () => {
    expect(driverBoardStatus(s({ truck_status: "out_of_service" }), TODAY, TZ)).toBe("out_of_service");
    expect(driverBoardStatus(s({ truck_in_repair: true, current_load_status: "loaded" }), TODAY, TZ)).toBe("out_of_service");
  });
  it("names each load step", () => {
    const steps = { assigned: "booked", en_route_to_shipper: "dispatched", at_shipper: "at_pickup", loaded: "loaded", en_route_to_receiver: "in_transit", at_receiver: "at_delivery" } as const;
    for (const [status, want] of Object.entries(steps)) {
      expect(driverBoardStatus(s({ current_load_status: status as keyof typeof steps }), TODAY, TZ)).toBe(want);
    }
  });
  it("is delivered after a delivery today in the room's zone, available after one late yesterday", () => {
    expect(driverBoardStatus(s({ last_delivered_at: "2026-12-08T15:00:00Z" }), TODAY, TZ)).toBe("delivered");
    // 23:30 Chicago on Dec 7 is already Dec 8 in UTC.
    expect(driverBoardStatus(s({ last_delivered_at: "2026-12-08T05:30:00Z" }), TODAY, TZ)).toBe("available");
  });
});

describe("locationText", () => {
  const now = new Date("2026-12-08T18:00:00Z");
  it("shows the place and the age", () => {
    expect(locationText({ location_label: "Joliet, IL", located_at: "2026-12-08T17:48:00Z" }, now, TZ)).toBe("Joliet, IL · 12 min");
    expect(locationText({ location_label: "Joliet, IL", located_at: "2026-12-08T15:00:00Z" }, now, TZ)).toBe("Joliet, IL · 3 h");
  });
  it("shows the date when older than a day", () => {
    expect(locationText({ location_label: "Joliet, IL", located_at: "2026-12-06T15:00:00Z" }, now, TZ)).toBe("Joliet, IL · Dec 6, 2026");
  });
  it("says no location without a label", () => {
    expect(locationText({ location_label: null, located_at: null }, now, TZ)).toBe("No location");
  });
});

describe("DRIVER_BOARD_STATUSES", () => {
  it("has ten distinct tones apart from delivered, which is drawn muted", () => {
    const tones = DRIVER_BOARD_STATUSES.filter((x) => x.value !== "delivered").map((x) => x.tone);
    expect(new Set(tones).size).toBe(9);
  });
});
