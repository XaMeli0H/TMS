import { formatWindow } from "@/lib/format/datetime";
import { formatStopWindow, stopDeadline } from "./fcfs";
import { parseLoadForm } from "./form";

const now = new Date("2026-12-01T12:00:00Z");
const tz = "America/Chicago";

describe("FCFS stop windows (group 3, point 5)", () => {
  it("an FCFS window reads 'FCFS ' and then the usual window; an appointment reads as before", () => {
    const s = "2026-12-03T14:00:00Z";
    const e = "2026-12-03T22:00:00Z";
    expect(formatStopWindow(s, e, tz, true, now)).toBe(`FCFS ${formatWindow(s, e, tz, now)}`);
    expect(formatStopWindow(s, null, tz, true, now)).toBe(`FCFS ${formatWindow(s, null, tz, now)}`);
    expect(formatStopWindow(s, e, tz, false, now)).toBe(formatWindow(s, e, tz, now));
    expect(formatStopWindow(s, e, tz, false, now, { zone: true })).toBe(formatWindow(s, e, tz, now, { zone: true }));
  });

  it("the deadline: FCFS without a close time is the end of the opening's local day", () => {
    expect(stopDeadline("2026-12-03T14:00:00Z", null, tz, true)).toBe("2026-12-04T05:59:59.999Z");
    expect(stopDeadline("2026-12-03T14:00:00Z", "2026-12-03T22:00:00Z", tz, true)).toBe("2026-12-03T22:00:00Z");
    expect(stopDeadline("2026-12-03T14:00:00Z", "2026-12-03T22:00:00Z", tz, false)).toBe("2026-12-03T22:00:00Z");
    expect(stopDeadline("2026-12-03T14:00:00Z", null, tz, false)).toBe("2026-12-03T14:00:00Z");
  });
});

describe("parseLoadForm reads the FCFS flag", () => {
  const GRV = "00000000-0000-4000-8000-0000000000a1";
  const PDX = "00000000-0000-4000-8000-0000000000a2";
  const f: Record<string, string> = {
    customer_id: "00000000-0000-4000-8000-000000000001",
    load_type: "spot",
    "stops.0.stop_type": "pickup",
    "stops.0.place_id": GRV,
    "stops.0.start_local": "2026-11-16T07:00",
    "stops.1.stop_type": "delivery",
    "stops.1.place_id": PDX,
    "stops.1.start_local": "2026-11-18T07:00",
    "stops.1.end_local": "2026-11-18T14:00",
    "charges.0.kind": "linehaul",
    "charges.0.amount": "6,500",
  };
  const ctx = { placeTimezones: { [GRV]: "America/New_York", [PDX]: "America/Los_Angeles" } };

  it("stops.N.fcfs=1 is FCFS; absent is an appointment", () => {
    const r = parseLoadForm({ ...f, "stops.1.fcfs": "1" }, ctx);
    expect(r.ok && r.value.stops.map((s) => s.fcfs)).toEqual([false, true]);
  });

  it("an FCFS stop that closes before it opens is refused as today", () => {
    expect(parseLoadForm({ ...f, "stops.1.fcfs": "1", "stops.1.end_local": "2026-11-18T06:59" }, ctx)).toEqual({
      ok: false,
      fieldErrors: { "stops.1.end_local": "window_end_before_start" },
    });
  });
});
