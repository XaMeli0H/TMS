import { renderToStaticMarkup } from "react-dom/server";
import { etaExtension } from "@/components/loads/eta-column";
import { loadColumns } from "@/components/loads/load-columns";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { loadEstimates } from "@/lib/dispatch/load-estimate";
import type { LoadListRow } from "@/types/database";
import { loadRow, PDX, stopView } from "./form-model.fixtures";
import { LOAD_LIST, LOAD_LIST_COLUMNS, type LoadListGridRow } from "./list";

// Fix wave D, fix round 1 (review I-1): the loads list and its export read an
// explicit column list of load_list. The card-only columns (the crew's other
// loads, the dated papers) are computed per row by the view, so selecting
// them would cost every live load of the room on every page; stop_search is
// only ever filtered on. Every column a grid cell, a CSV cell, the grid's row
// link or the list-side ETA estimate reads must be selected, so a new column
// can never silently read undefined.

const CARD_ONLY = [
  "driver_other_loads",
  "truck_other_loads",
  "trailer_other_loads",
  "driver_cdl_expires_on",
  "driver_medical_card_expires_on",
  "truck_inspection_expires_on",
  "truck_registration_expires_on",
  "trailer_inspection_expires_on",
  "trailer_registration_expires_on",
  "stop_search",
  "place_is_banned",
];

const selected = LOAD_LIST.select.split(",");

/** A load with every field filled, wrapped so every property read is recorded. */
function recorded(patch: Partial<LoadListRow>): { row: LoadListRow; seen: Set<string> } {
  const full = loadRow({
    status: "en_route_to_receiver",
    driver_id: "D-1",
    driver_name: "Victor Okafor",
    driver_number: "104",
    truck_id: "T-1",
    truck_unit: "1034",
    trailer_id: "R-1",
    trailer_unit: "27724",
    first_pickup_at: "2026-11-11T13:00:00Z",
    first_pickup_end: "2026-11-11T19:00:00Z",
    first_pickup_place_name: "Prairie Foods DC",
    first_pickup_city: "Groveport",
    first_pickup_state: "OH",
    first_pickup_tz: "America/New_York",
    last_delivery_at: "2026-11-16T15:00:00Z",
    last_delivery_end: "2026-11-16T22:00:00Z",
    last_delivery_place_name: "Cascade Cold Storage",
    last_delivery_city: "Portland",
    last_delivery_state: "OR",
    last_delivery_tz: "America/Los_Angeles",
    customer_ref: "3142728",
    ...patch,
  });
  // Every string key read is recorded, whether or not the fixture defines it
  // (fix round 2): a read of a card-only column the fixture leaves out must fail too.
  const seen = new Set<string>();
  const row = new Proxy(full, {
    get(t, k, r) {
      if (typeof k === "string") seen.add(k);
      return Reflect.get(t, k, r);
    },
  });
  return { row, seen };
}

describe("LOAD_LIST.select (the list's and the export's read)", () => {
  it("is an explicit column list: no *, no card-only column, no duplicates", () => {
    expect(selected).not.toContain("*");
    for (const c of CARD_ONLY) expect(selected).not.toContain(c);
    expect(new Set(selected).size).toBe(selected.length);
    expect(LOAD_LIST.select).toBe(LOAD_LIST_COLUMNS.join(","));
  });

  it("types the list's rows as the selected columns only: a card-only read does not compile (fix round 2)", () => {
    const r = {} as LoadListGridRow;
    // @ts-expect-error the crew's other loads are card-only
    void r.driver_other_loads;
    // @ts-expect-error the dated papers are card-only
    void r.truck_inspection_expires_on;
    // @ts-expect-error stop_search is filtered on, never selected
    void r.stop_search;
    expect(LOAD_LIST_COLUMNS).toContain("current_stop_city");
    expect(LOAD_LIST_COLUMNS).toContain("current_stop_state");
  });

  it("selects pod_state for the Docs column (Phase 4)", () => {
    expect(LOAD_LIST_COLUMNS).toContain("pod_state");
    const r = {} as LoadListGridRow;
    const state: "accepted" | "pending" | "none" = r.pod_state;
    void state;
  });

  it("still searches stop_search: filtered on, never selected", () => {
    expect(LOAD_LIST.search).toContain("stop_search");
  });

  it.each([
    ["an active load with an estimate", { status: "en_route_to_receiver" }],
    ["a booked load without crew or times", { status: "booked", driver_id: null, truck_id: null, trailer_id: null, driver_name: null, truck_unit: null, trailer_unit: null, loaded_mi: null }],
    ["a delivered load", { status: "delivered", billing_status: "billed" }],
  ] as const)("selects every column the grid, its CSV, the row link and the estimate read (%s)", (_label, patch) => {
    const { row, seen } = recorded(patch as Partial<LoadListRow>);
    const estimate: StopEstimate = { state: "estimated", bufferMin: 42, milesLeft: 120, risk: "ok" } as unknown as StopEstimate;
    const columns = loadColumns([etaExtension(new Map([[row.id, estimate]]))]);
    for (const c of columns) {
      renderToStaticMarkup(<>{c.cell(row)}</>);
      c.csv?.(row);
    }
    void row.id; // the grid's row key and link (DataGrid)
    loadEstimates({
      loads: [row],
      stops: [stopView(PDX, { id: "S-2", load_id: row.id, sequence: 2, stop_type: "delivery", appointment_start: "2026-11-16T15:00:00Z" })],
      positions: [{ truck_id: "T-1", lat: 45, lng: -120, located_at: "2026-11-15T12:00:00Z" }],
      clocks: [{ driver_id: "D-1", drive_remaining_min: 300, captured_at: "2026-11-15T12:00:00Z" }],
      now: new Date("2026-11-15T12:05:00Z"),
    });
    const missing = [...seen].filter((k) => !selected.includes(k));
    expect(missing).toEqual([]);
  });
});
