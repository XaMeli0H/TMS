// The map's trip strip (R-3): "ETA", never "ETA est."; zone names on each day-time exactly when the card shows them.
import { render, screen } from "@testing-library/react";
import { estimateStop } from "@/lib/dispatch/eta";
import { TripStrip } from "./trip-strip";

const W1 = estimateStop({
  now: new Date("2026-11-16T15:00:00Z"),
  position: { lat: 41.8781, lng: -87.6298, located_at: "2026-11-16T14:55:00Z" },
  driveRemainingMin: 660,
  stop: { lat: 39.7684, lng: -86.1581, appointment_start: "2026-11-16T13:00:00Z", appointment_end: "2026-11-17T03:00:00Z", arrived_at: null },
  distance: { miles: () => 600 },
});

describe("TripStrip", () => {
  it("the card shows zones: every day-time in the strip carries its zone's name", () => {
    render(<TripStrip estimate={W1} stopTz="America/Chicago" zoneLabels />);
    expect(screen.getByText("ETA · appointment closes Mon 11/16 9:00 PM CST")).toBeInTheDocument();
    expect(screen.getByText("Mon 11/16 7:55 PM CST")).toBeInTheDocument();
  });

  it("one zone: no zone names, and no 'est.'", () => {
    render(<TripStrip estimate={W1} stopTz="America/Chicago" zoneLabels={false} />);
    expect(screen.getByText("ETA · appointment closes Mon 11/16 9:00 PM")).toBeInTheDocument();
    expect(screen.getByText("Mon 11/16 7:55 PM")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Trip" })).not.toHaveTextContent(/est\./);
  });
});
