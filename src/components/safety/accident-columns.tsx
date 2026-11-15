import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { Pill } from "@/components/ui/pill";
import { formatCsvDateTime, formatDateTime } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import { ACCIDENT_STATUSES, preventableText, severityText } from "@/lib/safety/model";
import type { AccidentListRow } from "@/types/database";

const dash = <span className="text-muted">—</span>;

/** "Joliet, IL", "Joliet", "IL" or "". */
export const accidentPlace = (a: Pick<AccidentListRow, "city" | "state">) => [a.city, a.state].filter(Boolean).join(", ");

/** Columns of /safety/accidents and its export, in order; sortable keys match ACCIDENT_LIST.sort. Times in the room's zone. */
export function accidentColumns({ tz }: ListContext): ColumnDef<AccidentListRow>[] {
  return [
    { key: "date", header: "Date", width: 150, sortable: true, hideable: false, cell: (a) => <span className="font-semibold">{formatDateTime(a.occurred_at, tz)}</span>, csv: (a) => formatCsvDateTime(a.occurred_at, tz) },
    { key: "driver", header: "Driver", width: 160, sortable: true, cell: (a) => a.driver_name ?? dash, csv: (a) => a.driver_name ?? "" },
    { key: "truck", header: "Truck", width: 80, cell: (a) => a.truck_unit ?? dash, csv: (a) => a.truck_unit ?? "" },
    { key: "trailer", header: "Trailer", width: 80, cell: (a) => a.trailer_unit ?? dash, csv: (a) => a.trailer_unit ?? "" },
    { key: "place", header: "Location", width: 150, cell: (a) => accidentPlace(a) || dash, csv: accidentPlace },
    {
      key: "severity",
      header: "Severity",
      width: 90,
      sortable: true,
      cell: (a) => (a.severity === "major" ? <Pill tone="bad">Major</Pill> : severityText(a.severity)),
      csv: (a) => severityText(a.severity),
    },
    { key: "dot", header: "DOT recordable", width: 120, cell: (a) => (a.dot_recordable ? "Yes" : "No"), csv: (a) => (a.dot_recordable ? "Yes" : "No") },
    { key: "injuries", header: "Injuries", width: 76, align: "right", cell: (a) => String(a.injuries), csv: (a) => String(a.injuries) },
    { key: "fatalities", header: "Fatalities", width: 80, align: "right", defaultHidden: true, cell: (a) => String(a.fatalities), csv: (a) => String(a.fatalities) },
    { key: "preventable", header: "Preventable", width: 130, cell: (a) => preventableText(a.preventable), csv: (a) => preventableText(a.preventable) },
    {
      key: "damage",
      header: "Damage estimate",
      width: 130,
      align: "right",
      cell: (a) => (a.damage_estimate_cents === null ? dash : formatCents(a.damage_estimate_cents, { cents: "if_any" })),
      csv: (a) => (a.damage_estimate_cents === null ? "" : (a.damage_estimate_cents / 100).toFixed(2)),
    },
    { key: "load", header: "Load", width: 110, cell: (a) => a.load_number ?? dash, csv: (a) => a.load_number ?? "" },
    { key: "status", header: "Status", width: 100, sortable: true, cell: (a) => <StatusLabel value={a.status} options={ACCIDENT_STATUSES} />, csv: (a) => statusText(a.status, ACCIDENT_STATUSES) },
  ];
}
