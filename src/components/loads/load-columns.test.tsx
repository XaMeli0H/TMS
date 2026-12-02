import { render } from "@testing-library/react";
import type { ColumnDef } from "@/lib/grid/types";
import type { LoadListGridRow } from "@/lib/loads/list";
import type { LoadListRow } from "@/types/database";
import { LoadFooter } from "./load-footer";
import { loadColumns } from "./load-columns";
import { CSV_BOM, toCsv } from "@/lib/grid/csv";

/** One row of the CSV of the crew and money columns as header → value (their cells hold no commas). */
function csvOf(columns: ColumnDef<LoadListRow>[], r: LoadListRow): Record<string, string> {
  const [head, line] = toCsv(columns.filter((c) => ["driver", "rate"].includes(c.key)), [r]).slice(CSV_BOM.length).split("\r\n");
  const values = line.split(",");
  return Object.fromEntries(head.split(",").map((h, i) => [h, values[i]]));
}

const row = {
  id: "00000000-0000-4000-8000-000000000184",
  load_number: "2611-0184",
  status: "en_route_to_receiver",
  billing_status: "not_ready",
  load_type: "spot",
  customer_name: "TQL",
  customer_ref: "3142728",
  driver_name: "Marcus Hill",
  truck_unit: "1041",
  trailer_unit: "T-220",
  dispatcher_member_id: "m1",
  dispatcher_name: "Dana Whitfield",
  first_pickup_at: "2026-11-18T19:00:00Z",
  first_pickup_end: null,
  first_pickup_city: "Groveport",
  first_pickup_state: "OH",
  first_pickup_tz: "America/New_York",
  last_delivery_at: "2026-11-23T15:00:00Z",
  last_delivery_end: "2026-11-23T22:00:00Z",
  last_delivery_city: "Portland",
  last_delivery_state: "OR",
  last_delivery_tz: "America/Los_Angeles",
  total_cents: 650000,
  linehaul_cents: 650000,
  rate_basis_cents: 650000,
  fuel_surcharge_cents: 0,
  loaded_mi: 2402,
  loaded_mi_estimated: false,
} as LoadListRow;

const col = (key: string) => loadColumns().find((c) => c.key === key)!;
const text = (c: ColumnDef<LoadListRow>, r: LoadListRow) => render(<div>{c.cell(r)}</div>).container.textContent;

describe("loadColumns", () => {
  // The year is shown only outside the current one: read the cells in November 2026.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the mockup's columns minus ETA; the rest are hidden by default", () => {
    expect(loadColumns().filter((c) => !c.defaultHidden).map((c) => c.key)).toEqual(["load", "status", "customer", "driver", "pickup", "delivery", "rate"]);
    expect(loadColumns().filter((c) => c.defaultHidden).map((c) => c.key)).toEqual(["reference", "billing", "trailer", "dispatcher", "miles", "total_mi", "rpm_all", "actual_mi", "type", "docs", "trip"]);
    expect(loadColumns().filter((c) => c.hideable === false).map((c) => c.key)).toEqual(["load", "status"]);
    expect(loadColumns().every((c) => typeof c.csv === "function" || (c.csvColumns?.length ?? 0) > 0)).toBe(true);
  });

  it("0046: the Trip column shows the trip number (empty outside a trip)", () => {
    const trip = loadColumns().find((c) => c.key === "trip")!;
    expect(trip.header).toBe("Trip");
    expect(trip.csv!({ ...row, trip_id: "t1", trip_number: "T-2612-00004" } as LoadListRow)).toBe("T-2612-00004");
    expect(trip.csv!({ ...row, trip_id: null, trip_number: null } as LoadListRow)).toBe("");
  });

  it("the CSV has Driver, Truck and Trailer apart, and Linehaul and Total apart; the grid is unchanged (exploratory fix A2-4)", () => {
    const shown = loadColumns().filter((c) => !c.defaultHidden);
    const csv = toCsv(shown, [{ ...row, linehaul_cents: 650000, total_cents: 691250 }]).slice(CSV_BOM.length).split("\r\n");
    expect(csv[0]).toBe("Load,Status,Customer,Driver,Co-driver,Truck,Trailer,Pickup,Delivery,Linehaul,Total");
    expect(csv[1]).toMatch(/,Marcus Hill,,1041,T-220,.*,6500\.00,6912\.50$/);
    // The Trailer column shown as well: still one Trailer in the file.
    expect(toCsv(loadColumns(), [row]).slice(CSV_BOM.length).split("\r\n")[0].split(",").filter((h) => h === "Trailer")).toHaveLength(1);
    // On screen: one "Driver · Truck" column and one "Rate".
    expect(shown.map((c) => c.header)).toEqual(["Load", "Status", "Customer", "Driver · Truck", "Pickup", "Delivery", "Rate"]);
  });

  it("takes Phase 3's columns after a named column", () => {
    const eta: ColumnDef<LoadListGridRow> = { key: "eta", header: "ETA buffer", cell: () => "", csv: () => "" };
    expect(
      loadColumns([{ after: "delivery", columns: [eta] }])
        .map((c) => c.key)
        .slice(5, 8),
    ).toEqual(["delivery", "eta", "rate"]);
    expect(loadColumns().some((c) => /eta|left/i.test(c.header))).toBe(false);
  });

  it("the Reference cell is cut with an ellipsis and carries the whole reference as its title (OPS-6)", () => {
    const long = "QAOPS-LONGREFERENCEWITHOUTANYSPACES-0123456789";
    const { container } = render(<>{col("reference").cell({ ...row, customer_ref: long })}</>);
    expect(container.querySelector(".text-ellipsis")).toHaveTextContent(long);
    expect(container.querySelector(`[title="${long}"]`)).not.toBeNull();
  });

  it("renders Pickup and Delivery in each place's zone", () => {
    expect(text(col("pickup"), row)).toBe("Groveport, OHWed 11/18 2:00 PM");
    expect(text(col("delivery"), row)).toBe("Portland, ORMon 11/23 7:00 AM–2:00 PM");
    expect(col("pickup").csv!(row)).toBe("Groveport, OH · 2026-11-18 14:00 -05:00");
    expect(col("delivery").csv!(row)).toBe("Portland, OR · 2026-11-23 07:00 -08:00 – 2026-11-23 14:00 -08:00");
  });

  it("an FCFS pickup or delivery reads FCFS before its hours (group 3, point 5)", () => {
    const fcfs = { ...row, first_pickup_fcfs: true, last_delivery_fcfs: true };
    expect(text(col("pickup"), fcfs)).toBe("Groveport, OHFCFS Wed 11/18 2:00 PM");
    expect(text(col("delivery"), fcfs)).toBe("Portland, ORFCFS Mon 11/23 7:00 AM–2:00 PM");
  });

  it("a load of another year shows its year; the CSV always carries the date, time and offset", () => {
    const old = { ...row, first_pickup_at: "2025-12-30T19:00:00Z", last_delivery_at: "2026-01-02T15:00:00Z", last_delivery_end: null };
    expect(text(col("pickup"), old)).toBe("Groveport, OHTue 12/30/25 2:00 PM");
    expect(text(col("delivery"), old)).toBe("Portland, ORFri 1/2 7:00 AM");
    expect(col("pickup").csv!(old)).toBe("Groveport, OH · 2025-12-30 14:00 -05:00");
    expect(col("delivery").csv!(old)).toBe("Portland, OR · 2026-01-02 07:00 -08:00");
  });

  // Fix round 1, ruling 1: size for the common string, wrap the rare one — never cut, never scroll.
  const pieces = (node: ReturnType<ColumnDef<LoadListRow>["cell"]>) => {
    const { container } = render(<div>{node}</div>);
    return [...container.querySelectorAll("span.whitespace-nowrap")].map((e) => e.textContent);
  };

  it("a time wraps only at the space before the time: the date and the time each stay whole", () => {
    expect(pieces(col("pickup").cell(row))).toEqual(["Wed 11/18", "2:00 PM"]);
    const old = { ...row, first_pickup_at: "2025-12-30T19:00:00Z", last_delivery_at: "2025-12-29T15:00:00Z", last_delivery_end: "2025-12-29T22:00:00Z" };
    expect(pieces(col("pickup").cell(old))).toEqual(["Tue 12/30/25", "2:00 PM"]);
    expect(pieces(col("delivery").cell(old))).toEqual(["Mon 12/29/25", "7:00 AM–2:00 PM"]);
  });

  it("a delivery window across two days wraps after the dash and before each time, never cut", () => {
    const r = { ...row, last_delivery_at: "2026-11-24T06:00:00Z", last_delivery_end: "2026-11-24T10:00:00Z" };
    const { container } = render(<div>{col("delivery").cell(r)}</div>);
    expect(container.textContent).toBe("Portland, ORMon 11/23 10:00 PM – Tue 11/24 2:00 AM");
    expect(pieces(col("delivery").cell(r))).toEqual(["Mon 11/23", "10:00 PM –", "Tue 11/24", "2:00 AM"]);
    // The time line itself may wrap: it is never cut with an ellipsis.
    expect(container.querySelector(".whitespace-normal")?.closest(".text-ellipsis")).toBeNull();
  });

  it("the default columns fit the everyday layout: 928 px at 1440 with the full menu and the card open (ETA buffer counted at 98)", () => {
    const w = Object.fromEntries(loadColumns().map((c) => [c.key, c.width]));
    // Measured in a browser at 11.5 px (fix round 1): the load number "2611-00184" needs 110, "En route to receiver" 149,
    // "Wed 11/18 2:00 PM" 113 and "Mon 11/23 7:00 AM–2:00 PM" 151 with the cell padding.
    // Rate (exploratory fix A2-2): "$12,345.67" at 13 px is 72.5 px in a browser (Chromium, system font, tabular numerals);
    // as the last default column its cell pads 8 + 18 px, so 98.5 px: 99, the minimum that does not cut it.
    expect(w).toMatchObject({ load: 110, status: 152, customer: 100, driver: 100, pickup: 114, delivery: 154, rate: 99 });
    const shown = loadColumns().filter((c) => !c.defaultHidden);
    const sum = shown.reduce((n, c) => n + (c.width ?? 0), 0) + 98;
    expect(shown.every((c) => typeof c.width === "number")).toBe(true);
    expect(sum).toBeLessThanOrEqual(928);
  });

  it("Docs (Phase 4): POD state from pod_state, hidden by default everywhere (the grid has no per-tab defaults)", () => {
    const docs = col("docs");
    expect(docs).toMatchObject({ header: "Docs", defaultHidden: true });
    expect(docs.hideable).not.toBe(false);
    expect(text(docs, { ...row, pod_state: "accepted" })).toBe("POD ✓");
    expect(text(docs, { ...row, pod_state: "pending" })).toBe("POD pending");
    expect(text(docs, { ...row, pod_state: "none" })).toBe("No POD");
    expect(docs.csv!({ ...row, pod_state: "pending" })).toBe("POD pending");
    // Shown, it still leaves the default layout inside 1440 px with the card open once the ETA buffer is hidden.
    expect(docs.width).toBeLessThanOrEqual(98);
  });

  it("CSV money is plain dollars; statuses are their labels", () => {
    expect(csvOf(loadColumns(), row)).toMatchObject({ Linehaul: "6500.00", Total: "6500.00" });
    expect(csvOf(loadColumns(), { ...row, total_cents: 5, linehaul_cents: 3 })).toMatchObject({ Linehaul: "0.03", Total: "0.05" });
    expect(col("status").csv!(row)).toBe("En route to receiver");
    expect(col("billing").csv!(row)).toBe("Not ready");
  });

  it("never rounds the rate: whole dollars without decimals, anything else with its cents (exploratory fix A2-2)", () => {
    expect(text(col("rate"), { ...row, total_cents: 90050, loaded_mi: null })).toBe("$900.50");
    expect(text(col("rate"), { ...row, total_cents: 1234567, loaded_mi: null })).toBe("$12,345.67");
    expect(text(col("rate"), { ...row, total_cents: 185000, loaded_mi: null })).toBe("$1,850");
    // The export was already exact.
    expect(csvOf(loadColumns(), { ...row, total_cents: 90050 })).toMatchObject({ Total: "900.50" });
    expect(csvOf(loadColumns(), { ...row, total_cents: -90050 })).toMatchObject({ Total: "-900.50" });
  });

  it("keeps lumper out of the rate per mile", () => {
    const r = { ...row, total_cents: 675000, linehaul_cents: 650000, rate_basis_cents: 650000 /* 25000 lumper */, loaded_mi: 2402 };
    expect(text(col("rate"), r)).toBe("$6,750$2.71/mi");
  });

  it("a team row shows both drivers, and the export has a Co-driver column", () => {
    const team = { ...row, driver_name: "Lee", co_driver_id: "d-2", co_driver_name: "Ortiz" };
    expect(text(col("driver"), team)).toBe("Lee / Ortiz1041");
    expect(col("driver").phoneCell!(team)).toBe("Lee / Ortiz · 1041");
    expect(csvOf(loadColumns(), team)).toMatchObject({ Driver: "Lee", "Co-driver": "Ortiz", Truck: "1041" });
  });

  it("driver and truck, or a dash; loaded miles with est. when estimated", () => {
    expect(text(col("driver"), row)).toBe("Marcus Hill1041");
    expect(text(col("driver"), { ...row, driver_name: null, truck_unit: null })).toBe("—");
    expect(csvOf(loadColumns(), { ...row, driver_name: null, truck_unit: null, trailer_unit: null })).toMatchObject({ Driver: "", "Co-driver": "", Truck: "", Trailer: "" });
    expect(text(col("miles"), { ...row, loaded_mi: 2402.4, loaded_mi_estimated: true })).toBe("2,402 mi est.");
    expect(col("miles").csv!({ ...row, loaded_mi: 2402.4 })).toBe("2402.4");
    expect(text(col("pickup"), { ...row, first_pickup_at: null, first_pickup_city: null, first_pickup_state: null, first_pickup_tz: null })).toBe("—");
  });

  it("Total mi, All-mile RPM and Actual mi (spec 2026-12-01): hidden by default, from the row's own miles", () => {
    for (const k of ["total_mi", "rpm_all", "actual_mi"]) expect(col(k).defaultHidden).toBe(true);
    // Rate $2,000 (linehaul 1,900 + fuel 100); actual loaded 950, planned empty 50: total 1,000 mi, not all actual.
    const r = { ...row, linehaul_cents: 190000, rate_basis_cents: 200000, loaded_mi: 900, empty_mi: 50, actual_loaded_mi: 950, actual_empty_mi: null } as LoadListRow;
    expect(text(col("total_mi"), r)).toBe("1,000 mi est.");
    expect(text(col("rpm_all"), r)).toBe("$2.00/mi est.");
    expect(text(col("actual_mi"), r)).toBe("950 + — mi");
    expect(col("rpm_all").csv!(r)).toBe("$2.00/mi");
    const both = { ...r, actual_empty_mi: 50 } as LoadListRow;
    expect(text(col("total_mi"), both)).toBe("1,000 mi");
    expect(text(col("actual_mi"), both)).toBe("950 + 50 = 1,000 mi");
    const none = { ...row, loaded_mi: null, empty_mi: null, actual_loaded_mi: null, actual_empty_mi: null } as LoadListRow;
    expect(text(col("total_mi"), none)).toBe("—");
    expect(text(col("rpm_all"), none)).toBe("—");
    expect(text(col("actual_mi"), none)).toBe("—");
    expect(col("actual_mi").csv!(none)).toBe("");
  });

  it("cells contain no links of their own", () => {
    for (const c of loadColumns()) expect(render(<div>{c.cell(row)}</div>).container.querySelector("a")).toBeNull();
  });
});

describe("LoadFooter", () => {
  it("count and sums; count only above the export cap", () => {
    const sums = { linehaulCents: 4890000, totalCents: 5230000, loadedMi: 6210.4 };
    expect(render(<LoadFooter totals={{ count: 14, sums }} />).container.textContent).toBe("14 loads · $48,900 linehaul · $52,300 total · 6,210 loaded mi");
    expect(render(<LoadFooter totals={{ count: 1, sums: { linehaulCents: 0, totalCents: 0, loadedMi: 0 } }} />).container.textContent).toBe("1 load · $0 linehaul · $0 total · 0 loaded mi");
    expect(render(<LoadFooter totals={{ count: 14201, sums: null }} />).container.textContent).toBe("14,201 loads");
  });

  it("never rounds the sums (exploratory fix A2-2)", () => {
    const sums = { linehaulCents: 240050, totalCents: 1234567, loadedMi: 10 };
    expect(render(<LoadFooter totals={{ count: 2, sums }} />).container.textContent).toBe("2 loads · $2,400.50 linehaul · $12,345.67 total · 10 loaded mi");
  });
});
