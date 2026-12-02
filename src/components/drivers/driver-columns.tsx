import { expiryAlert, ExpiryValue } from "@/components/masterdata/expiry-value";
import { statusText } from "@/components/masterdata/status-label";
import { StatusCell } from "@/components/masterdata/status-menu";
import { DRIVER_LIST } from "@/lib/drivers/list";
import { DRIVER_STATUSES, driverName, driverTypeText } from "@/lib/drivers/model";
import { formatDate } from "@/lib/format/datetime";
import { formatUsPhone } from "@/lib/format/us";
import type { ColumnDef } from "@/lib/grid/types";
import type { ListContext } from "@/lib/masterdata/list";
import type { DriverListRow } from "@/types/database";
import { memberReferenceName } from "@/lib/masterdata/references";

const dash = <span className="text-muted">—</span>;

/**
 * Columns of /drivers and its export, in order; sortable keys match DRIVER_LIST.sort.
 * Truck and Trailer (Task 4) are the driver's open assignments; "—" when none or not visible.
 */
export function driverColumns({ today, canEdit }: ListContext): ColumnDef<DriverListRow>[] {
  return [
    // Phone card (docs/mobile.md): "Kevin Brandt ● Active" / "D-106 · Truck 1036 · phone" / CDL or medical card that needs attention.
    { key: "name", header: "Name", width: 180, sortable: true, hideable: false, phone: "primary", cell: (d) => <span className="font-semibold">{driverName(d)}</span>, csv: driverName },
    { key: "number", header: "Number", width: 96, sortable: true, phone: "secondary", cell: (d) => d.driver_number, csv: (d) => d.driver_number },
    { key: "status", header: "Status", width: 130, sortable: true, phone: "primary", cell: (d) => <StatusCell entity="drivers" id={d.id} updatedAt={d.updated_at} value={d.status} options={DRIVER_STATUSES} defaultTab={DRIVER_LIST.defaultTab} canEdit={canEdit} />, csv: (d) => statusText(d.status, DRIVER_STATUSES) },
    { key: "truck", header: "Truck", width: 96, sortable: true, phone: "secondary", phoneCell: (d) => (d.truck_unit ? `Truck ${d.truck_unit}` : null), cell: (d) => d.truck_unit ?? dash, csv: (d) => d.truck_unit ?? "" },
    { key: "trailer", header: "Trailer", width: 96, sortable: true, cell: (d) => d.trailer_unit ?? dash, csv: (d) => d.trailer_unit ?? "" },
    { key: "type", header: "Type", width: 130, cell: (d) => driverTypeText(d.driver_type), csv: (d) => driverTypeText(d.driver_type) },
    { key: "team", header: "Team", width: 140, sortable: true, cell: (d) => d.team_name ?? dash, csv: (d) => d.team_name ?? "" },
    { key: "fleet_manager", header: "Dispatcher", width: 150, cell: (d) => memberReferenceName(d.fleet_manager_member_id, d.fleet_manager_name) ?? dash, csv: (d) => memberReferenceName(d.fleet_manager_member_id, d.fleet_manager_name) ?? "" },
    { key: "phone", header: "Phone", width: 130, phone: "secondary", phoneCell: (d) => (d.phone ? formatUsPhone(d.phone) : null), cell: (d) => (d.phone ? formatUsPhone(d.phone) : ""), csv: (d) => (d.phone ? formatUsPhone(d.phone) : "") },
    { key: "cdl", header: "CDL expires", sortable: true, phone: "tertiary", phoneCell: (d) => expiryAlert("CDL", d.cdl_expires_on, today), cell: (d) => <ExpiryValue date={d.cdl_expires_on} today={today} />, csv: (d) => d.cdl_expires_on ?? "" },
    {
      key: "medical",
      header: "Medical card expires",
      sortable: true,
      phone: "tertiary",
      phoneCell: (d) => expiryAlert("Medical card", d.medical_card_expires_on, today),
      cell: (d) => <ExpiryValue date={d.medical_card_expires_on} today={today} />,
      csv: (d) => d.medical_card_expires_on ?? "",
    },
    { key: "hired", header: "Hired", width: 110, cell: (d) => (d.hired_on ? formatDate(d.hired_on) : ""), csv: (d) => d.hired_on ?? "" },
  ];
}
