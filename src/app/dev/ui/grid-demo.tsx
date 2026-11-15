import { DetailPanel } from "@/components/shell/detail-panel";
import { DataGrid } from "@/components/grid/data-grid";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import { formatCents } from "@/lib/format/money";
import { PAGE_SIZE, pageRange } from "@/lib/grid/query";
import { filterSchemas, gridHref, parseGridState } from "@/lib/grid/url-state";
import type { ColumnDef, FilterDef, GridSchema } from "@/lib/grid/types";

// Fictional rows for the gallery: sorting, filtering and paging happen here, in memory.

interface DemoLoad {
  id: string;
  number: string;
  status: string;
  customer: string;
  driver: string;
  pickup: string;
  rateCents: number;
  tab: "active" | "booked" | "done";
}

const STATUSES: { value: string; label: string; tone: StatusTone; tab: DemoLoad["tab"] }[] = [
  { value: "late", label: "Late risk", tone: "bad", tab: "active" },
  { value: "at_shipper", label: "At shipper", tone: "warn", tab: "active" },
  { value: "to_receiver", label: "En route to receiver", tone: "ok", tab: "active" },
  { value: "booked", label: "Booked", tone: "blue", tab: "booked" },
  { value: "delivered", label: "Delivered", tone: "teal", tab: "done" },
];
const CUSTOMERS = ["TQL", "Arrive Logistics", "Forward Air", "OTT Logistics", "Landstar", "Schneider", "Coyote", "Echo"];
const DRIVERS = ["Marcus Hill", "Ben Foster", "Dana Kowal", "Ray Banks", "Tom Nguyen", "Luis Ortega"];

const ROWS: DemoLoad[] = Array.from({ length: 60 }, (_, i) => {
  const st = STATUSES[i % STATUSES.length];
  return {
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    number: `2611-${String(100 + i).padStart(4, "0")}`,
    status: st.value,
    customer: CUSTOMERS[(i * 3) % CUSTOMERS.length],
    driver: DRIVERS[(i * 5) % DRIVERS.length],
    pickup: `2026-11-${String(1 + ((i * 7) % 28)).padStart(2, "0")}`,
    rateCents: 120000 + ((i * 37) % 50) * 9000,
    tab: st.tab,
  };
});

const FILTERS: FilterDef[] = [
  { key: "status", label: "Status", type: "enum", options: STATUSES.map((s) => ({ value: s.value, label: s.label })) },
  { key: "customer", label: "Customer", type: "text" },
  { key: "pickup", label: "Pickup", type: "date" },
];

const SCHEMA: GridSchema = {
  tabs: ["active", "booked", "done"],
  defaultTab: "active",
  sortable: ["number", "status", "pickup", "rate"],
  filters: filterSchemas(FILTERS),
  defaultSort: { key: "number", dir: "asc" },
};

const statusOf = (v: string) => STATUSES.find((s) => s.value === v) ?? STATUSES[0];

const COLUMNS: ColumnDef<DemoLoad>[] = [
  { key: "number", header: "Load", width: 104, sortable: true, hideable: false, cell: (r) => <span className="font-semibold">{r.number}</span>, csv: (r) => r.number },
  {
    key: "status",
    header: "Status",
    width: 190,
    sortable: true,
    cell: (r) => (
      <span className="flex items-center gap-[7px]">
        <StatusDot tone={statusOf(r.status).tone} />
        {statusOf(r.status).label}
      </span>
    ),
    csv: (r) => statusOf(r.status).label,
  },
  { key: "customer", header: "Customer", cell: (r) => r.customer, csv: (r) => r.customer },
  { key: "driver", header: "Driver", cell: (r) => r.driver, csv: (r) => r.driver },
  { key: "pickup", header: "Pickup", sortable: true, cell: (r) => r.pickup, csv: (r) => r.pickup },
  { key: "rate", header: "Rate", width: 98, align: "right", sortable: true, cell: (r) => formatCents(r.rateCents), csv: (r) => formatCents(r.rateCents) },
];

export function GridDemo({ searchParams, withPanel }: { searchParams: Record<string, string | string[] | undefined>; withPanel?: boolean }) {
  const state = parseGridState(searchParams, SCHEMA);
  let rows = ROWS.filter((r) => r.tab === (state.tab ?? "active"));
  const counts = { active: 0, booked: 0, done: 0 };
  for (const r of ROWS) counts[r.tab]++;

  const status = state.filters.enums.status;
  if (status) rows = rows.filter((r) => status.includes(r.status));
  const customer = state.filters.texts.customer?.toLowerCase();
  if (customer) rows = rows.filter((r) => r.customer.toLowerCase().includes(customer));
  const { from, to } = state.filters.dates.pickup ?? { from: null, to: null };
  if (from) rows = rows.filter((r) => r.pickup >= from);
  if (to) rows = rows.filter((r) => r.pickup <= to);
  if (state.q) rows = rows.filter((r) => `${r.number} ${r.customer} ${r.driver}`.toLowerCase().includes(state.q.toLowerCase()));

  const key = state.sort?.key;
  const dir = state.sort?.dir === "desc" ? -1 : 1;
  const pick = (r: DemoLoad) => (key === "rate" ? r.rateCents : key === "pickup" ? r.pickup : key === "status" ? r.status : r.number);
  rows = [...rows].sort((a, b) => (pick(a) < pick(b) ? -dir : pick(a) > pick(b) ? dir : 0));

  const total = rows.length;
  const range = pageRange(state.page);
  const pageRows = rows.slice(range.from, Math.min(range.to + 1, range.from + PAGE_SIZE));
  const selected = state.id ?? ROWS[2].id;

  const open = withPanel && state.id ? ROWS.find((r) => r.id === state.id) : undefined;
  const grid = (
    <DataGrid
      tableKey="dev-loads"
      pathname="/dev/ui"
      schema={SCHEMA}
      searchParams={searchParams}
      state={{ ...state, id: selected }}
      columns={COLUMNS}
      rows={pageRows}
      total={total}
      tabs={[
        { key: "active", label: "Active", count: counts.active },
        { key: "booked", label: "Booked", count: counts.booked },
        { key: "done", label: "Delivered", count: counts.done },
      ]}
      filters={FILTERS}
      prefs={null}
      empty={null}
      exportHref="/dev/ui"
      footer={<span>Demo data</span>}
    />
  );
  if (!withPanel) return grid;
  return (
    <div className="flex min-h-0 flex-1">
      {grid}
      {open ? (
        <DetailPanel key={open.id} title={open.number} closeHref={gridHref("/dev/ui", SCHEMA, state, { id: null })}>
          <p className="m-0 text-text2">{open.customer}</p>
        </DetailPanel>
      ) : null}
    </div>
  );
}
