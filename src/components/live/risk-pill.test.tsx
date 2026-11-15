// Fix wave C-3: the card's pill writes the buffer as the loads list and the risk list do ("+0h 28m").
import { estimateStop } from "@/lib/dispatch/eta";
import { bufferLabel } from "@/lib/dispatch/trip";
import { riskPillText } from "./risk-pill";

const NOW = new Date("2026-11-16T15:00:00Z");
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
/** The truck at the stop: no driving, so the buffer is the window's minutes left. */
const withBuffer = (min: number) =>
  estimateStop({ now: NOW, position: { lat: 41, lng: -90, located_at: at(0) }, driveRemainingMin: 600, stop: { lat: 41, lng: -90, appointment_start: at(-60), appointment_end: at(min), arrived_at: null } });

describe("riskPillText", () => {
  it("writes the buffer in the list's form, under an hour too", () => {
    expect(riskPillText(withBuffer(28))).toEqual({ text: "At risk · +0h 28m", tone: "warn" });
    expect(riskPillText(withBuffer(65))).toEqual({ text: "On time · +1h 05m", tone: "ok" });
    for (const b of [28, 65, 600]) expect(riskPillText(withBuffer(b)).text).toContain(bufferLabel(withBuffer(b)).text);
  });
});
