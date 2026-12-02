import { expiryAlert, ExpiryValue, NO_EXPIRY_TEXT } from "@/components/masterdata/expiry-value";
import { statusText } from "@/components/masterdata/status-label";
import { formatMiles } from "@/lib/format/distance";
import type { ColumnDef } from "@/lib/grid/types";
import { UNIT_COLUMN_WIDTH } from "@/lib/grid/unit-column";
import type { ListContext } from "@/lib/masterdata/list";
import { StatusCell } from "@/components/masterdata/status-menu";
import { TRUCK_LIST } from "@/lib/trucks/list";
import { ownershipText, TRUCK_STATUSES } from "@/lib/trucks/model";
import type { TruckListRow as Truck } from "@/types/database";

const ownText = (t: Truck) => ownershipText(t.ownership, t.ownership_option?.label);
const plateText = (t: Truck) => [t.plate_number, t.plate_state].filter(Boolean).join(" ");

/** Columns of /trucks and its export; column keys that are sortable match TRUCK_LIST.sort. */
export function truckColumns({ today, canEdit }: ListContext): ColumnDef<Truck>[] {
  return [
    // Room for a 12-character unit number before it is cut; the full number is the cell's tooltip (FL-17).
    {
      key: "unit",
      header: "Unit",
      width: UNIT_COLUMN_WIDTH,
      sortable: true,
      hideable: false,
      phone: "primary",
      cell: (t) => (
        <span className="font-semibold" title={t.unit_number}>
          {t.unit_number}
        </span>
      ),
      csv: (t) => t.unit_number,
    },
    // Phone card (docs/mobile.md): "1031 ● Active" / "2021 Freightliner Cascadia · P1031TM IL" / an expiry that needs attention.
    { key: "status", header: "Status", width: 150, sortable: true, phone: "primary", cell: (t) => <StatusCell entity="trucks" id={t.id} updatedAt={t.updated_at} value={t.status} options={TRUCK_STATUSES} defaultTab={TRUCK_LIST.defaultTab} canEdit={canEdit} />, csv: (t) => statusText(t.status, TRUCK_STATUSES) },
    { key: "year", header: "Year", width: 64, sortable: true, phone: "secondary", phoneCell: (t) => [t.year, t.make, t.model].filter(Boolean).join(" ") || null, cell: (t) => t.year ?? "", csv: (t) => (t.year === null ? "" : String(t.year)) },
    { key: "make", header: "Make", width: 120, sortable: true, phone: "hidden", cell: (t) => t.make ?? "", csv: (t) => t.make ?? "" },
    { key: "model", header: "Model", width: 120, phone: "hidden", cell: (t) => t.model ?? "", csv: (t) => t.model ?? "" },
    { key: "vin", header: "VIN", width: 170, defaultHidden: true, cell: (t) => t.vin ?? "", csv: (t) => t.vin ?? "" },
    { key: "plate", header: "Plate", width: 110, phone: "secondary", phoneCell: (t) => plateText(t) || null, cell: (t) => plateText(t), csv: plateText },
    { key: "ownership", header: "Ownership", width: 130, cell: ownText, csv: ownText },
    { key: "vendor", header: "Vendor", width: 140, defaultHidden: true, cell: (t) => t.vendor ?? "", csv: (t) => t.vendor ?? "" },
    { key: "eld_mac", header: "ELD MAC address", width: 160, defaultHidden: true, phone: "hidden", cell: (t) => <span className="num">{t.eld_mac_address ?? ""}</span>, csv: (t) => t.eld_mac_address ?? "" },
    { key: "toll_device", header: "Toll device", width: 130, defaultHidden: true, phone: "hidden", cell: (t) => t.toll_device_number ?? "", csv: (t) => t.toll_device_number ?? "" },
    {
      key: "odometer",
      header: "Odometer",
      width: 100,
      align: "right",
      sortable: true,
      cell: (t) => (t.odometer_mi === null ? "" : `${formatMiles(t.odometer_mi)} mi`),
      csv: (t) => (t.odometer_mi === null ? "" : String(t.odometer_mi)),
    },
    {
      key: "inspection",
      header: "Inspection expires",
      sortable: true,
      phone: "tertiary",
      phoneCell: (t) => expiryAlert("Inspection", t.annual_inspection_expires_on, today),
      cell: (t) => <ExpiryValue date={t.annual_inspection_expires_on} today={today} />,
      csv: (t) => t.annual_inspection_expires_on ?? "",
    },
    {
      key: "registration",
      header: "Registration expires",
      sortable: true,
      phone: "tertiary",
      phoneCell: (t) => expiryAlert("Registration", t.registration_expires_on, today),
      cell: (t) => <ExpiryValue date={t.registration_expires_on} today={today} noExpiry={t.registration_no_expiry} />,
      csv: (t) => t.registration_expires_on ?? (t.registration_no_expiry ? NO_EXPIRY_TEXT : ""),
    },
  ];
}
