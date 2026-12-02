import type { ReactNode } from "react";
import { crewLabel } from "@/lib/dispatchers/defaults";
import { StatusLabel, statusText } from "@/components/masterdata/status-label";
import { formatCsvDateTime, formatDayTime } from "@/lib/format/datetime";
import { fcfsText, formatStopWindow } from "@/lib/loads/fcfs";
import { formatMiles } from "@/lib/format/distance";
import { POD_STATE_LABELS } from "@/lib/documents/pod";
import { formatCents } from "@/lib/format/money";
import type { ColumnDef } from "@/lib/grid/types";
import { loadRatePerMile, loadRpm, type Rpm } from "@/lib/loads/money";
import { BILLING_STATUSES, LOAD_STATUSES, LOAD_TYPES } from "@/lib/loads/model";
import { memberReferenceName } from "@/lib/masterdata/references";
import type { LoadListGridRow } from "@/lib/loads/list";

/**
 * Columns a later phase adds (Phase 3: ETA buffer, miles left), each group
 * placed right after the column keyed `after`.
 */
export interface LoadColumnExtension {
  after: string;
  columns: ColumnDef<LoadListGridRow>[];
}

const dash = <span className="text-muted">—</span>;

/**
 * The mockup's cell: a main line and a muted sub-line. The main line is cut
 * with an ellipsis; a time sub-line (`wrap`) is never cut: it wraps (TimeText).
 */
function Lines({ main, sub, wrap = false }: { main: ReactNode; sub?: ReactNode; wrap?: boolean }) {
  return (
    <>
      <div className="overflow-hidden text-ellipsis">{main}</div>
      {sub ? <div className={wrap ? "text-secondary text-muted" : "overflow-hidden text-ellipsis text-secondary text-muted"}>{sub}</div> : null}
    </>
  );
}

/** "Mon 11/23 10:00 PM – Tue 11/24 2:00 AM" → ["Mon 11/23", "10:00 PM –", "Tue 11/24", "2:00 AM"]: the places a time line may break, before a time and after the dash. */
export const timePieces = (text: string): string[] => text.split(/ (?=\d{1,2}:\d{2} [AP]M)|(?<=–) /);

/**
 * A shown time that wraps instead of being cut (fix round 1, ruling 1). The
 * columns are sized for the common string ("Wed 11/18 14:00", "Mon 11/23
 * 07:00–14:00"); a date with a year or a window across two days breaks at the
 * space before a time or after the dash and takes another line. The date and
 * the time each stay whole.
 */
function TimeText({ text }: { text: string }) {
  const parts = timePieces(text);
  return (
    <span className="whitespace-normal">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 ? " " : null}
          <span className="whitespace-nowrap">{p}</span>
        </span>
      ))}
    </span>
  );
}

const placeText = (city: string | null, state: string | null, name: string | null) => (city ? [city, state].filter(Boolean).join(", ") : (name ?? ""));
/** "2026-11-18T19:00:00Z" in New York → "2026-11-18 14:00 -05:00": the place's wall clock with its UTC offset, for CSV. */
const localText = (iso: string, tz: string) => formatCsvDateTime(iso, tz);

const pickupPlace = (l: LoadListGridRow) => placeText(l.first_pickup_city, l.first_pickup_state, l.first_pickup_place_name);
const deliveryPlace = (l: LoadListGridRow) => placeText(l.last_delivery_city, l.last_delivery_state, l.last_delivery_place_name);

function pickupCsv(l: LoadListGridRow): string {
  const when = l.first_pickup_at && l.first_pickup_tz ? localText(l.first_pickup_at, l.first_pickup_tz) : "";
  return [pickupPlace(l), when].filter(Boolean).join(" · ");
}

function deliveryCsv(l: LoadListGridRow): string {
  const tz = l.last_delivery_tz;
  const when = l.last_delivery_at && tz ? localText(l.last_delivery_at, tz) + (l.last_delivery_end ? ` – ${localText(l.last_delivery_end, tz)}` : "") : "";
  return [deliveryPlace(l), when].filter(Boolean).join(" · ");
}

/** 650000 → "6500.00": plain dollars for CSV, from integer cents without float rounding. */
function dollarsCsv(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const dispatcherText = (l: LoadListGridRow) => memberReferenceName(l.dispatcher_member_id, l.dispatcher_name);
const typeText = (l: LoadListGridRow) => LOAD_TYPES.find((t) => t.value === l.load_type)?.label ?? l.load_type;
const podText = (l: LoadListGridRow) => POD_STATE_LABELS[l.pod_state] ?? "";

/** The row's miles for the optional route-miles columns (spec 2026-12-01): actual where known, else planned. */
const rpmOf = (l: LoadListGridRow): Rpm =>
  loadRpm({ rate_cents: l.rate_basis_cents, loaded_mi: l.loaded_mi, empty_mi: l.empty_mi, actual_loaded_mi: l.actual_loaded_mi ?? null, actual_empty_mi: l.actual_empty_mi ?? null });
const est = <span className="text-muted"> est.</span>;
/** "950 + 50 = 1,000 mi", "950 + — mi" with a part unknown, or "" with none. */
function actualText(l: LoadListGridRow): string {
  const a = l.actual_loaded_mi ?? null;
  const b = l.actual_empty_mi ?? null;
  if (a === null && b === null) return "";
  const part = (v: number | null) => (v === null ? "—" : formatMiles(v));
  return a !== null && b !== null ? `${part(a)} + ${part(b)} = ${formatMiles(Math.round((a + b) * 10) / 10)} mi` : `${part(a)} + ${part(b)} mi`;
}

/**
 * Columns of /loads and its export, in order; sortable keys match LOAD_LIST.sort.
 * Pickup and Delivery are shown in each place's own zone. This is the Phase 3
 * extension point: `extensions` add ETA buffer and miles left without a placeholder here.
 */
export function loadColumns(extensions: readonly LoadColumnExtension[] = []): ColumnDef<LoadListGridRow>[] {
  const columns: ColumnDef<LoadListGridRow>[] = [
    // Phone card (docs/mobile.md): "2611-00050 ● Assigned … $1,865" / "Green Bay, WI → Kansas City, MO" /
    // "Dmitri Volkov · 1035 · Sun 11/29 10:00 · +6h 34m". Columns a person hides stay off the card too.
    { key: "load", header: "Load", width: 110, sortable: true, hideable: false, phone: "primary", cell: (l) => <span className="font-semibold">{l.load_number}</span>, csv: (l) => l.load_number },
    { key: "status", header: "Status", width: 152, sortable: true, hideable: false, phone: "primary", cell: (l) => <StatusLabel value={l.status} options={LOAD_STATUSES} />, csv: (l) => statusText(l.status, LOAD_STATUSES) },
    // Widths (fix round 1, ruling 1): the default columns plus the ETA buffer (98) fit 928 px, the table
    // at 1440 px with the full menu and the card open, so the grid never scrolls sideways there. Measured
    // in a browser: Load fits "2611-00184", Status "En route to receiver", Pickup "Wed 11/18 14:00",
    // Delivery "Mon 11/23 07:00–14:00"; a rarer one wraps (TimeText). Customer and Driver have a width
    // because a fixed table gives auto columns only what is left (nothing, on a narrow screen).
    { key: "customer", header: "Customer", width: 100, sortable: true, phone: "hidden", cell: (l) => l.customer_name, csv: (l) => l.customer_name },
    {
      key: "driver",
      header: "Driver · Truck",
      width: 100,
      sortable: true,
      phone: "tertiary",
      // A team (0042) reads "Lee / Ortiz".
      phoneCell: (l) => [crewLabel(l.driver_name, l.co_driver_name), l.truck_unit].filter(Boolean).join(" · ") || null,
      cell: (l) => (l.driver_name || l.truck_unit ? <Lines main={crewLabel(l.driver_name, l.co_driver_name) || dash} sub={l.truck_unit} /> : dash),
      // The CSV keeps the crew apart, one column each (exploratory fix A2-4).
      csvColumns: [
        { header: "Driver", csv: (l) => l.driver_name ?? "" },
        { header: "Co-driver", csv: (l) => l.co_driver_name ?? "" },
        { header: "Truck", csv: (l) => l.truck_unit ?? "" },
        { header: "Trailer", csv: (l) => l.trailer_unit ?? "" },
      ],
    },
    {
      key: "pickup",
      header: "Pickup",
      width: 114,
      sortable: true,
      // The card's route line is the Delivery column's; here the pickup time.
      phone: "tertiary",
      phoneCell: (l) => (l.first_pickup_at && l.first_pickup_tz ? formatDayTime(l.first_pickup_at, l.first_pickup_tz) : null),
      cell: (l) => (pickupPlace(l) || l.first_pickup_at ? <Lines main={pickupPlace(l) || dash} wrap sub={l.first_pickup_at && l.first_pickup_tz ? <TimeText text={fcfsText(l.first_pickup_fcfs, formatDayTime(l.first_pickup_at, l.first_pickup_tz))} /> : null} /> : dash),
      csv: pickupCsv,
    },
    {
      key: "delivery",
      header: "Delivery",
      width: 154,
      sortable: true,
      phone: "secondary",
      phoneCell: (l) => (pickupPlace(l) || deliveryPlace(l) ? `${pickupPlace(l) || "—"} → ${deliveryPlace(l) || "—"}` : null),
      cell: (l) =>
        deliveryPlace(l) || l.last_delivery_at ? (
          <Lines main={deliveryPlace(l) || dash} wrap sub={l.last_delivery_at && l.last_delivery_tz ? <TimeText text={formatStopWindow(l.last_delivery_at, l.last_delivery_end, l.last_delivery_tz, l.last_delivery_fcfs === true)} /> : null} />
        ) : (
          dash
        ),
      csv: deliveryCsv,
    },
    {
      key: "rate",
      header: "Rate",
      // 99: "$12,345.67" is 72.5 px at 13 px plus the last column's 8 + 18 px padding (exploratory fix A2-2).
      width: 99,
      align: "right",
      sortable: true,
      phone: "primary",
      phoneCell: (l) => <span className="font-semibold">{formatCents(l.total_cents, { cents: "if_any" })}</span>,
      cell: (l) => <Lines main={formatCents(l.total_cents, { cents: "if_any" })} sub={loadRatePerMile({ rate_cents: l.rate_basis_cents, loaded_mi: l.loaded_mi })} />,
      // The CSV has linehaul and total apart, exact (exploratory fix A2-4).
      csvColumns: [
        { header: "Linehaul", csv: (l) => dollarsCsv(l.linehaul_cents) },
        { header: "Total", csv: (l) => dollarsCsv(l.total_cents) },
      ],
    },
    { key: "reference", header: "Reference", width: 100, defaultHidden: true, cell: (l) => (l.customer_ref ? <Lines main={<span title={l.customer_ref}>{l.customer_ref}</span>} /> : dash), csv: (l) => l.customer_ref ?? "" },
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
    {
      key: "total_mi",
      header: "Total mi",
      width: 110,
      align: "right",
      defaultHidden: true,
      cell: (l) => {
        const r = rpmOf(l);
        return r.totalMi === null ? dash : <>{formatMiles(r.totalMi)} mi{r.totalActual ? null : est}</>;
      },
      csv: (l) => (rpmOf(l).totalMi === null ? "" : String(rpmOf(l).totalMi)),
    },
    {
      key: "rpm_all",
      header: "All-mile RPM",
      width: 120,
      align: "right",
      defaultHidden: true,
      cell: (l) => {
        const r = rpmOf(l);
        return r.allMile === null ? dash : <>{r.allMile}{r.allMileActual ? null : est}</>;
      },
      csv: (l) => rpmOf(l).allMile ?? "",
    },
    { key: "actual_mi", header: "Actual mi", width: 150, align: "right", defaultHidden: true, cell: (l) => actualText(l) || dash, csv: actualText },
    { key: "type", header: "Type", width: 90, defaultHidden: true, cell: typeText, csv: typeText },
    // Phase 4: the POD at a glance (load_list.pod_state). Hidden by default on every tab: the grid's
    // defaults are per table, not per tab, so Delivered and Needs billing cannot show it by default alone.
    { key: "docs", header: "Docs", width: 96, defaultHidden: true, cell: (l) => <span className={l.pod_state === "accepted" ? undefined : "text-muted"}>{podText(l)}</span>, csv: podText },
    // 0046: the load's trip, if any (the card links to its panel).
    { key: "trip", header: "Trip", width: 120, defaultHidden: true, cell: (l) => l.trip_number ?? dash, csv: (l) => l.trip_number ?? "" },
  ];
  for (const ext of extensions) {
    const at = columns.findIndex((c) => c.key === ext.after);
    if (at < 0) throw new RangeError(`loadColumns: no column "${ext.after}" to place columns after`);
    columns.splice(at + 1, 0, ...ext.columns);
  }
  return columns;
}
