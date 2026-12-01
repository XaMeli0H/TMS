// Fix wave W3 (final review B-I3): the hours tiles show the stored clock with
// its age; once older than STALE_HOS_MIN they say it is not used for the ETA.
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { DriverHos } from "@/types/database";
import { HosTiles } from "./hos-tiles";

const NOW = new Date("2026-11-16T20:00:00Z"); // Mon 14:00 in Chicago
const TZ = "America/Chicago";
const hos = (capturedAt: string): DriverHos =>
  ({ id: "h", organization_id: "o", driver_id: "d", duty_status: "driving", drive_remaining_min: 125, shift_remaining_min: 300, cycle_remaining_min: 2460, captured_at: capturedAt }) as DriverHos;

describe("HosTiles", () => {
  it("a current clock: values and the time it was reported, nothing more", () => {
    render(<HosTiles hos={hos("2026-11-16T19:30:00Z")} tz={TZ} now={NOW} />);
    expect(screen.getByText("2h 05m")).toBeInTheDocument();
    expect(screen.getByText("Driving · as of Mon 11/16 1:30 PM")).toBeInTheDocument();
    expect(screen.queryByText(/not used for ETA/)).toBeNull();
  });

  it("an old clock: the stored values stay, with their age and that the ETA does not use them", () => {
    render(<HosTiles hos={hos("2026-11-16T19:29:59.999Z")} tz={TZ} now={NOW} />);
    expect(screen.getByText("2h 05m")).toBeInTheDocument();
    expect(screen.getByText(/^Driving · as of Mon 11\/16 1:29 PM/)).toBeInTheDocument();
    expect(screen.getByText("0h 30m old, not used for ETA")).toBeInTheDocument();
  });

  it("a clock from another day says the day and its age in hours", () => {
    render(<HosTiles hos={hos("2026-11-14T17:00:00Z")} tz={TZ} now={NOW} />);
    expect(screen.getByText(/as of Sat 11\/14 11:00/)).toBeInTheDocument();
    expect(screen.getByText("51h 00m old, not used for ETA")).toBeInTheDocument();
  });

  it("no clock: says so", () => {
    render(<HosTiles hos={null} tz={TZ} now={NOW} />);
    expect(screen.getByText("No hours from telematics")).toBeInTheDocument();
  });
});
