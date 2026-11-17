import { expiryAlert, ExpiryValue } from "@/components/masterdata/expiry-value";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import type { ColumnDef } from "@/lib/grid/types";
import { UNIT_COLUMN_WIDTH } from "@/lib/grid/unit-column";
import type { ListContext } from "@/lib/masterdata/list";
import { equipmentTypeText, TRAILER_STATUSES } from "@/lib/trailers/model";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import type { Trailer } from "@/types/database";

const ownershipText = (v: string) => OWNERSHIP_OPTIONS.find((o) => o.value === v)?.label ?? v;
const plateText = (t: Trailer) => [t.plate_number, t.plate_state].filter(Boolean).join(" ");

/** Columns of /trailers and its export; column keys that are sortable match TRAILER_LIST.sort. */
export function trailerColumns({ today }: ListContext): ColumnDef<Trailer>[] {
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
    // Phone card (docs/mobile.md): "27725 ● Active" / "Dry van · 53 ft · plate" / an expiry that needs attention.
    { key: "status", header: "Status", width: 150, sortable: true, phone: "primary", cell: (t) => <StatusLabel value={t.status} options={TRAILER_STATUSES} />, csv: (t) => statusText(t.status, TRAILER_STATUSES) },
    { key: "type", header: "Type", width: 100, sortable: true, phone: "secondary", cell: (t) => equipmentTypeText(t.equipment_type), csv: (t) => equipmentTypeText(t.equipment_type) },
    {
      key: "length",
      header: "Length",
      width: 72,
      align: "right",
      phone: "secondary",
      phoneCell: (t) => (t.length_ft === null ? null : `${t.length_ft} ft`),
      cell: (t) => (t.length_ft === null ? "" : `${t.length_ft} ft`),
      csv: (t) => (t.length_ft === null ? "" : String(t.length_ft)),
    },
    { key: "year", header: "Year", width: 64, sortable: true, cell: (t) => t.year ?? "", csv: (t) => (t.year === null ? "" : String(t.year)) },
    { key: "make", header: "Make", width: 120, cell: (t) => t.make ?? "", csv: (t) => t.make ?? "" },
    { key: "vin", header: "VIN", width: 170, defaultHidden: true, cell: (t) => t.vin ?? "", csv: (t) => t.vin ?? "" },
    { key: "plate", header: "Plate", width: 110, phone: "secondary", phoneCell: (t) => plateText(t) || null, cell: (t) => plateText(t), csv: plateText },
    { key: "ownership", header: "Ownership", width: 130, cell: (t) => ownershipText(t.ownership), csv: (t) => ownershipText(t.ownership) },
    { key: "vendor", header: "Vendor", width: 140, defaultHidden: true, cell: (t) => t.vendor ?? "", csv: (t) => t.vendor ?? "" },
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
