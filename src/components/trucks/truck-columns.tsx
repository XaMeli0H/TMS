import { expiryAlert, ExpiryValue } from "@/components/masterdata/expiry-value";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { formatMiles } from "@/lib/format/distance";
import type { ColumnDef } from "@/lib/grid/types";
import { UNIT_COLUMN_WIDTH } from "@/lib/grid/unit-column";
import type { ListContext } from "@/lib/masterdata/list";
import { OWNERSHIP_OPTIONS, TRUCK_STATUSES } from "@/lib/trucks/model";
import type { Truck } from "@/types/database";

const ownershipText = (v: string) => OWNERSHIP_OPTIONS.find((o) => o.value === v)?.label ?? v;
const plateText = (t: Truck) => [t.plate_number, t.plate_state].filter(Boolean).join(" ");

/** Columns of /trucks and its export; column keys that are sortable match TRUCK_LIST.sort. */
export function truckColumns({ today }: ListContext): ColumnDef<Truck>[] {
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
    { key: "status", header: "Status", width: 150, sortable: true, phone: "primary", cell: (t) => <StatusLabel value={t.status} options={TRUCK_STATUSES} />, csv: (t) => statusText(t.status, TRUCK_STATUSES) },
    { key: "year", header: "Year", width: 64, sortable: true, phone: "secondary", phoneCell: (t) => [t.year, t.make, t.model].filter(Boolean).join(" ") || null, cell: (t) => t.year ?? "", csv: (t) => (t.year === null ? "" : String(t.year)) },
    { key: "make", header: "Make", width: 120, sortable: true, phone: "hidden", cell: (t) => t.make ?? "", csv: (t) => t.make ?? "" },
    { key: "model", header: "Model", width: 120, phone: "hidden", cell: (t) => t.model ?? "", csv: (t) => t.model ?? "" },
    { key: "vin", header: "VIN", width: 170, defaultHidden: true, cell: (t) => t.vin ?? "", csv: (t) => t.vin ?? "" },
    { key: "plate", header: "Plate", width: 110, phone: "secondary", phoneCell: (t) => plateText(t) || null, cell: (t) => plateText(t), csv: plateText },
    { key: "ownership", header: "Ownership", width: 130, cell: (t) => ownershipText(t.ownership), csv: (t) => ownershipText(t.ownership) },
    { key: "vendor", header: "Vendor", width: 140, defaultHidden: true, cell: (t) => t.vendor ?? "", csv: (t) => t.vendor ?? "" },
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
      cell: (t) => <ExpiryValue date={t.registration_expires_on} today={today} />,
      csv: (t) => t.registration_expires_on ?? "",
    },
  ];
}
