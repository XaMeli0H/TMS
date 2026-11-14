import type { ReactNode } from "react";
import { formatDayTime, formatDuration, todayIn } from "@/lib/format/datetime";
import type { DriverHos, DutyStatus } from "@/types/database";

const DUTY: Record<DutyStatus, string> = {
  off_duty: "Off duty",
  sleeper_berth: "Sleeper berth",
  driving: "Driving",
  on_duty: "On duty",
  yard_move: "Yard move",
  personal_conveyance: "Personal conveyance",
  unknown: "Duty status unknown",
};

const dash = "—";
/** Cycle in whole hours, as the mockup: 2460 → "41h". */
const hours = (min: number | null) => (min === null ? dash : `${Math.floor(min / 60)}h`);
const hm = (min: number | null) => (min === null ? dash : formatDuration(min));

/** "14:02" today in `tz`, "Mon 14:02" on another day. */
function asOf(iso: string, tz: string, now: Date): string {
  const dayTime = formatDayTime(iso, tz);
  return todayIn(tz, new Date(iso)) === todayIn(tz, now) ? dayTime.slice(dayTime.indexOf(" ") + 1) : dayTime;
}

/**
 * The driver's hours-of-service clocks under the crew (the mockup's `.hos`):
 * Drive, Shift, Cycle, then the duty status and when the provider reported
 * them. A driver without a clock says so instead of showing zeros.
 */
export function HosTiles({ hos, tz, now }: { hos: DriverHos | null; tz: string; now: Date }): ReactNode {
  if (!hos) return <p className="m-0 text-secondary text-muted">No hours from telematics</p>;
  const tiles: [string, string][] = [
    ["Drive", hm(hos.drive_remaining_min)],
    ["Shift", hm(hos.shift_remaining_min)],
    ["Cycle", hours(hos.cycle_remaining_min)],
  ];
  return (
    <div className="flex flex-col gap-1.5">
      <dl className="num m-0 grid grid-cols-3 gap-2">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-[8px] border border-tile-line bg-tile px-2.5 py-[7px]">
            <dt className="text-label uppercase tracking-[.06em] text-muted">{label}</dt>
            <dd className="m-0 text-[14px] font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="text-secondary text-muted">
        {DUTY[hos.duty_status]} · as of {asOf(hos.captured_at, tz, now)}
      </div>
    </div>
  );
}
