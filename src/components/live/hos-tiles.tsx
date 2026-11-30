import type { ReactNode } from "react";
import { isHosCurrent } from "@/lib/dispatch/eta";
import { formatDayTime, formatDuration } from "@/lib/format/datetime";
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

/** "Tue 11/17 14:02": the one day-and-time format, today included (a time is never shown without its date). */
function asOf(iso: string, tz: string, now: Date, zone: boolean): string {
  return formatDayTime(iso, tz, now, { zone });
}

/** "0h 42m old, not used for ETA"; a clock from the future only says it is not used. */
function ageText(iso: string, now: Date): string {
  const min = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  return min >= 0 ? `${formatDuration(min)} old, not used for ETA` : "Not used for ETA";
}

/**
 * The driver's hours-of-service clocks under the crew (the mockup's `.hos`):
 * Drive, Shift, Cycle, then the duty status and when the provider reported
 * them. A driver without a clock says so instead of showing zeros. A clock
 * older than STALE_HOS_MIN (or from the future) still shows its values, with
 * its age and that the ETA does not use it (it assumes a full clock).
 * `tz`: the reader's display zone (an event time).
 * `zoneLabels`: the card shows more than one zone, so "as of" names it.
 */
export function HosTiles({
  hos,
  tz,
  now,
  zoneLabels = false,
}: {
  /** A driver_hos row, or the clock the live view carries (unitHos). */
  hos: Pick<DriverHos, "duty_status" | "drive_remaining_min" | "shift_remaining_min" | "cycle_remaining_min" | "captured_at"> | null;
  tz: string;
  now: Date;
  zoneLabels?: boolean;
}): ReactNode {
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
        {DUTY[hos.duty_status]} · as of {asOf(hos.captured_at, tz, now, zoneLabels)}
        {isHosCurrent(hos.captured_at, now) ? null : (
          <>
            {" · "}
            <span className="text-warn">{ageText(hos.captured_at, now)}</span>
          </>
        )}
      </div>
    </div>
  );
}
