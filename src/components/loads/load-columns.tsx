import type { ReactNode } from "react";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { formatDayTime, formatWindow, utcToZonedLocal } from "@/lib/format/datetime";
import { formatMiles } from "@/lib/format/distance";
import { formatCents } from "@/lib/format/money";
import type { ColumnDef } from "@/lib/grid/types";
import { loadRatePerMile } from "@/lib/loads/money";
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";
import { memberReferenceName } from "@/lib/masterdata/references";
import type { LoadListRow } from "@/types/database";

/**
 * Columns a later phase adds (Phase 3: ETA buffer, miles left), each group
 * placed right after the column keyed `after`.
 */
export interface LoadColumnExtension {
  after: string;
  columns: ColumnDef<LoadListRow>[];
}

const dash = <span className="text-muted">—</span>;

/** The mockup's cell: a main line and a muted sub-line, each cut with an ellipsis. */
function Lines({ main, sub }: { main: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <div className="overflow-hidden text-ellipsis">{main}</div>
      {sub ? <div className="overflow-hidden text-ellipsis text-secondary text-muted">{sub}</div> : null}
    </>
  );
}

const placeText = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : (name ?? ""));
/** "2026-11-18T19:00:00Z" in New York → "2026-11-18 14:00": the place's wall clock, for CSV. */
const localText = (iso: string, tz: string) => utcToZonedLocal(iso, tz).replace("T", " ");

const pickupPlace = (l: LoadListRow) => placeText(l.first_pickup_city, l.first_pickup_state, l.first_pickup_place_name);
const deliveryPlace = (l: LoadListRow) => placeText(l.last_delivery_city, l.last_delivery_state, l.last_delivery_place_name);

function pickupCsv(l: LoadListRow): string {
  const when = l.first_pickup_at && l.first_pickup_tz ? localText(l.first_pickup_at, l.first_pickup_tz) : "";
  return [pickupPlace(l), when].filter(Boolean).join(" · ");
}

function deliveryCsv(l: LoadListRow): string {
  const tz = l.last_delivery_tz;
  const when = l.last_delivery_at && tz ? localText(l.last_delivery_at, tz) + (l.last_delivery_end ? ` – ${localText(l.last_delivery_end, tz)}` : "") : "";
  return [deliveryPlace(l), when].filter(Boolean).join(" · ");
}

/** 650000 → "6500.00": plain dollars for CSV, from integer cents without float rounding. */
function dollarsCsv(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const driverCsv = (l: LoadListRow) => [l.driver_name, l.truck_unit].filter(Boolean).join(" · ");
const dispatcherText = (l: LoadListRow) => memberReferenceName(l.dispatcher_member_id, l.dispatcher_name);
const typeText = (l: LoadListRow) => LOAD_TYPES.find((t) => t.value === l.load_type)?.label ?? l.load_type;

/**
 * Columns of /loads and its export, in order; sortable keys match LOAD_LIST.sort.
 * Pickup and Delivery are shown in each place's own zone. This is the Phase 3
 * extension point: `extensions` add ETA buffer and miles left without a placeholder here.
 */
export function loadColumns(extensions: readonly LoadColumnExtension[] = []): ColumnDef<LoadListRow>[] {
  const columns: ColumnDef<LoadListRow>[] = [
    { key: "load", header: "Load", width: 118, sortable: true, hideable: false, cell: (l) => <span className="font-semibold">{l.load_number}</span>, csv: (l) => l.load_number },
    { key: "status", header: "Status", width: 162, sortable: true, hideable: false, cell: (l) => <StatusLabel value={l.status} options={LOAD_STATUSES} />, csv: (l) => statusText(l.status, LOAD_STATUSES) },
    { key: "customer", header: "Customer", sortable: true, cell: (l) => l.customer_name, csv: (l) => l.customer_name },
    {
      key: "driver",
      header: "Driver · Truck",
      sortable: true,
      cell: (l) => (l.driver_name || l.truck_unit ? <Lines main={l.driver_name ?? dash} sub={l.truck_unit} /> : dash),
      csv: driverCsv,
    },
    {
      key: "pickup",
      header: "Pickup",
      sortable: true,
      cell: (l) => (pickupPlace(l) || l.first_pickup_at ? <Lines main={pickupPlace(l) || dash} sub={l.first_pickup_at && l.first_pickup_tz ? formatDayTime(l.first_pickup_at, l.first_pickup_tz) : null} /> : dash),
      csv: pickupCsv,
    },
    {
      key: "delivery",
      header: "Delivery",
      sortable: true,
      cell: (l) =>
        deliveryPlace(l) || l.last_delivery_at ? (
          <Lines main={deliveryPlace(l) || dash} sub={l.last_delivery_at && l.last_delivery_tz ? formatWindow(l.last_delivery_at, l.last_delivery_end, l.last_delivery_tz) : null} />
        ) : (
          dash
        ),
      csv: deliveryCsv,
    },
    {
      key: "rate",
      header: "Rate",
      width: 98,
      align: "right",
      sortable: true,
      cell: (l) => <Lines main={formatCents(l.total_cents, { cents: false })} sub={loadRatePerMile(l)} />,
      csv: (l) => dollarsCsv(l.total_cents),
    },
    { key: "reference", header: "Reference", width: 100, defaultHidden: true, cell: (l) => l.customer_ref ?? dash, csv: (l) => l.customer_ref ?? "" },
    {
      key: "billing",
      header: "Billing",
      width: 130,
      defaultHidden: true,
      cell: (l) => <StatusLabel value={l.billing_status} options={BILLING_STATUSES} />,
      csv: (l) => statusText(l.billing_status, BILLING_STATUSES),
    },
    { key: "trailer", header: "Trailer", width: 80, defaultHidden: true, cell: (l) => l.trailer_unit ?? dash, csv: (l) => l.trailer_unit ?? "" },
    { key: "dispatcher", header: "Dispatcher", width: 130, defaultHidden: true, cell: (l) => dispatcherText(l) ?? dash, csv: (l) => dispatcherText(l) ?? "" },
    {
      key: "miles",
      header: "Loaded mi",
      width: 100,
      align: "right",
      defaultHidden: true,
      cell: (l) =>
        l.loaded_mi === null ? (
          dash
        ) : (
          <>
            {formatMiles(l.loaded_mi)} mi{l.loaded_mi_estimated ? <span className="text-muted"> est.</span> : null}
          </>
        ),
      csv: (l) => (l.loaded_mi === null ? "" : String(l.loaded_mi)),
    },
    { key: "type", header: "Type", width: 90, defaultHidden: true, cell: typeText, csv: typeText },
  ];
  for (const ext of extensions) {
    const at = columns.findIndex((c) => c.key === ext.after);
    if (at < 0) throw new RangeError(`loadColumns: no column "${ext.after}" to place columns after`);
    columns.splice(at + 1, 0, ...ext.columns);
  }
  return columns;
}
