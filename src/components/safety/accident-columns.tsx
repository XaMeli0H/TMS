import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { Pill } from "@/components/ui/pill";
import { formatCsvDateTime, formatDateTime } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import { accidentDays } from "@/lib/safety/days";
import { ACCIDENT_STATUSES, preventableText, severityText } from "@/lib/safety/model";
import type { AccidentListRow } from "@/types/database";

const dash = <span className="text-muted">—</span>;

/** "Joliet, IL", "Joliet", "IL" or "". */
export const accidentPlace = (a: Pick<AccidentListRow, "city" | "state">) => [a.city, a.state].filter(Boolean).join(", ");

/**
 * Columns of /safety/accidents and its export, in order; sortable keys match ACCIDENT_LIST.sort. Times in the room's zone.
 * On a phone's card (docs/mobile.md): the date and the status, then "Rosa Jimenez · Truck 1037 · Gary, IN",
 * then the severity, the injured and the damage estimate.
 */
export function accidentColumns({ tz, today }: ListContext): ColumnDef<AccidentListRow>[] {
  return [
    { key: "date", header: "Date", width: 150, sortable: true, hideable: false, cell: (a) => <span className="font-semibold">{formatDateTime(a.occurred_at, tz)}</span>, csv: (a) => formatCsvDateTime(a.occurred_at, tz) },
    { key: "driver", header: "Driver", width: 160, sortable: true, phone: "secondary", cell: (a) => a.driver_name ?? dash, csv: (a) => a.driver_name ?? "" },
    { key: "truck", header: "Truck", width: 80, phone: "secondary", phoneCell: (a) => (a.truck_unit ? `Truck ${a.truck_unit}` : null), cell: (a) => a.truck_unit ?? dash, csv: (a) => a.truck_unit ?? "" },
    { key: "trailer", header: "Trailer", width: 80, phone: "hidden", cell: (a) => a.trailer_unit ?? dash, csv: (a) => a.trailer_unit ?? "" },
    { key: "place", header: "Location", width: 150, phone: "secondary", phoneCell: (a) => accidentPlace(a) || null, cell: (a) => accidentPlace(a) || dash, csv: accidentPlace },
    {
      key: "severity",
      header: "Severity",
      width: 90,
      sortable: true,
      phone: "tertiary",
      cell: (a) => (a.severity === "major" ? <Pill tone="bad">Major</Pill> : severityText(a.severity)),
      csv: (a) => severityText(a.severity),
    },
    { key: "dot", header: "DOT recordable", width: 120, phone: "hidden", cell: (a) => (a.dot_recordable ? "Yes" : "No"), csv: (a) => (a.dot_recordable ? "Yes" : "No") },
    { key: "injuries", header: "Injuries", width: 76, align: "right", phone: "tertiary", phoneCell: (a) => (a.injuries > 0 ? `${a.injuries} injured` : null), cell: (a) => String(a.injuries), csv: (a) => String(a.injuries) },
    { key: "fatalities", header: "Fatalities", width: 80, align: "right", defaultHidden: true, phone: "hidden", cell: (a) => String(a.fatalities), csv: (a) => String(a.fatalities) },
    { key: "preventable", header: "Preventable", width: 130, phone: "hidden", cell: (a) => preventableText(a.preventable), csv: (a) => preventableText(a.preventable) },
    {
      key: "damage",
      header: "Damage estimate",
      width: 130,
      align: "right",
      phone: "tertiary",
      phoneCell: (a) => (a.damage_estimate_cents === null ? null : `Damage ${formatCents(a.damage_estimate_cents, { cents: "if_any" })}`),
      cell: (a) => (a.damage_estimate_cents === null ? dash : formatCents(a.damage_estimate_cents, { cents: "if_any" })),
      csv: (a) => (a.damage_estimate_cents === null ? "" : (a.damage_estimate_cents / 100).toFixed(2)),
    },
    { key: "load", header: "Load", width: 110, phone: "hidden", cell: (a) => a.load_number ?? dash, csv: (a) => a.load_number ?? "" },
    // Wide enough for "Waiting on police report"; the title still reads it where a person narrows the column.
    {
      key: "status",
      header: "Status",
      width: 190,
      sortable: true,
      phone: "primary",
      cell: (a) => (
        <span title={statusText(a.status, ACCIDENT_STATUSES)}>
          <StatusLabel value={a.status} options={ACCIDENT_STATUSES} />
        </span>
      ),
      csv: (a) => statusText(a.status, ACCIDENT_STATUSES),
    },
    // Calendar days in the room's zone; not sortable (the Date column gives that order).
    { key: "days_open", header: "Days open", width: 90, align: "right", phone: "hidden", cell: (a) => <span className="num">{accidentDays(a, today, tz).open}</span>, csv: (a) => String(accidentDays(a, today, tz).open) },
    {
      key: "in_status",
      header: "In status",
      width: 90,
      align: "right",
      phone: "hidden",
      cell: (a) => {
        const n = accidentDays(a, today, tz).inStatus;
        return n === null ? dash : <span className="num">{n}</span>;
      },
      csv: (a) => String(accidentDays(a, today, tz).inStatus ?? ""),
    },
  ];
}
