import { loadErrorCode, loadErrorField } from "./db-errors";

describe("loadErrorCode (database errors of the load functions → stable codes)", () => {
  it("contract values", () => {
    expect(loadErrorCode({ code: "P0001", message: "stale_record" })).toBe("stale_record");
    expect(loadErrorCode({ code: "P0001", message: "stop_locked" })).toBe("stop_locked");
    expect(loadErrorCode({ code: "P0001", message: "time_before_previous" })).toBe("time_before_previous");
    expect(loadErrorCode({ code: "23514", message: 'new row for relation "loads" violates check constraint "loads_crew_required"' })).toBe("crew_required");
    expect(loadErrorCode({ code: "23514", message: 'violates check constraint "load_charges_amount_cents_check"' })).toBe("invalid_money");
    expect(loadErrorCode({ code: "22P02", message: 'invalid input syntax for type bigint: "1.5"' })).toBe("invalid_money");
    expect(loadErrorCode({ code: "42501", message: "permission denied for table loads" })).toBe("forbidden");
    expect(loadErrorCode({ code: "42P01", message: "x" })).toBeNull();
  });

  it("every code the functions raise by name is recognised; nothing else is", () => {
    for (const c of ["not_found", "forbidden", "load_cancelled", "stops_invalid", "charges_locked", "driver_inactive", "asset_archived", "note_required", "no_next_step",
      "no_previous_step", "billing_started", "not_cancellable", "not_delivered", "invalid_transition", "time_in_future", "invalid_choice"] as const) {
      expect(loadErrorCode({ code: "P0001", message: c })).toBe(c);
    }
    expect(loadErrorCode({ code: "P0001", message: "something else" })).toBeNull();
    expect(loadErrorCode({ code: "P0001", message: "stale_record; drop table" })).toBeNull();
  });

  it("a lock another writer holds is a stale record; the cap on a charge is invalid money; a stop number clash is stops_invalid", () => {
    expect(loadErrorCode({ code: "55P03", message: "could not obtain lock on row in relation \"loads\"" })).toBe("stale_record");
    expect(loadErrorCode({ code: "23514", message: 'violates check constraint "load_charges_amount_cents_max"' })).toBe("invalid_money");
    expect(loadErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "load_stops_sequence_key"' })).toBe("stops_invalid");
    expect(loadErrorCode({ code: "42501", message: "loads_edit_required" })).toBe("forbidden");
    expect(loadErrorCode({ code: "23514", message: 'violates check constraint "loads_weight_lb_check"' })).toBeNull();
  });
});

describe("loadErrorField (the DETAIL of a raised code)", () => {
  it("names only form keys", () => {
    expect(loadErrorField({ details: "driver_id" })).toBe("driver_id");
    expect(loadErrorField({ details: "stops.3.place_id" })).toBe("stops.3.place_id");
    expect(loadErrorField({ details: "stops" })).toBe("stops");
    expect(loadErrorField({ details: "route" })).toBeNull();
    expect(loadErrorField({ details: null })).toBeNull();
    expect(loadErrorField({})).toBeNull();
  });
});
