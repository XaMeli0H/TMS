import { ExpiryValue } from "@/components/masterdata/expiry-value";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { DRIVER_STATUSES, driverName, driverTypeText } from "@/lib/drivers/model";
import { formatDate } from "@/lib/format/datetime";
import { formatUsPhone } from "@/lib/format/us";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import type { DriverListRow } from "@/types/database";

const dash = <span className="text-muted">—</span>;

/**
 * Columns of /drivers and its export, in order; sortable keys match DRIVER_LIST.sort.
 * Task 4 adds Truck and Trailer: append them to this list.
 */
export function driverColumns({ today }: ListContext): ColumnDef<DriverListRow>[] {
  return [
    { key: "name", header: "Name", width: 180, sortable: true, hideable: false, cell: (d) => <span className="font-semibold">{driverName(d)}</span>, csv: driverName },
    { key: "number", header: "Number", width: 96, sortable: true, cell: (d) => d.driver_number, csv: (d) => d.driver_number },
    { key: "status", header: "Status", width: 130, sortable: true, cell: (d) => <StatusLabel value={d.status} options={DRIVER_STATUSES} />, csv: (d) => statusText(d.status, DRIVER_STATUSES) },
    { key: "type", header: "Type", width: 130, cell: (d) => driverTypeText(d.driver_type), csv: (d) => driverTypeText(d.driver_type) },
    { key: "team", header: "Team", width: 140, sortable: true, cell: (d) => d.team_name ?? dash, csv: (d) => d.team_name ?? "" },
    { key: "fleet_manager", header: "Fleet manager", width: 150, cell: (d) => d.fleet_manager_name ?? dash, csv: (d) => d.fleet_manager_name ?? "" },
    { key: "phone", header: "Phone", width: 130, cell: (d) => (d.phone ? formatUsPhone(d.phone) : ""), csv: (d) => (d.phone ? formatUsPhone(d.phone) : "") },
    { key: "cdl", header: "CDL expires", sortable: true, cell: (d) => <ExpiryValue date={d.cdl_expires_on} today={today} />, csv: (d) => d.cdl_expires_on ?? "" },
    {
      key: "medical",
      header: "Medical card expires",
      sortable: true,
      cell: (d) => <ExpiryValue date={d.medical_card_expires_on} today={today} />,
      csv: (d) => d.medical_card_expires_on ?? "",
    },
    { key: "hired", header: "Hired", width: 110, cell: (d) => (d.hired_on ? formatDate(d.hired_on) : ""), csv: (d) => d.hired_on ?? "" },
  ];
}
