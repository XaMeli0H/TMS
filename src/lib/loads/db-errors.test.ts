import { loadErrorCode, loadErrorField, loadFailure } from "./db-errors";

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
      "no_previous_step", "billing_started", "not_cancellable", "not_delivered", "invalid_transition", "time_in_future", "time_too_old", "invalid_choice"] as const) {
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

// Fix round 1 (F3): a field-addressed refusal shows on that field only when the dialog has it.
describe("loadFailure (database error → form state of one dialog)", () => {
  const values = { id: "x" };
  const crew = { code: "P0001", message: "driver_inactive", details: "driver_id" };
  it("the status dialog has no crew fields: driver_inactive and asset_archived are form errors", () => {
    expect(loadFailure(crew, values, ["at_local"])).toEqual({ error: "driver_inactive", values });
    expect(loadFailure({ code: "P0001", message: "asset_archived", details: "trailer_id" }, values, ["note"])).toEqual({ error: "asset_archived", values });
  });
  it("the assign dialog has them: a field error", () => {
    expect(loadFailure(crew, values, ["driver_id", "truck_id", "trailer_id"])).toEqual({ fieldErrors: { driver_id: "driver_inactive" }, values });
  });
  it("stop keys are mapped to posted names, and dropped to the form error when the row is unknown", () => {
    const err = { code: "P0001", message: "invalid_choice", details: "stops.1.place_id" };
    const fieldOf = (f: string) => (f === "stops.1.place_id" ? "stops.4.place_id" : null);
    expect(loadFailure(err, values, ["stops.4.place_id"], fieldOf)).toEqual({ fieldErrors: { "stops.4.place_id": "invalid_choice" }, values });
    expect(loadFailure(err, values, [], () => null)).toEqual({ error: "invalid_choice", values });
  });
  it("an unknown error is save_failed; a code without DETAIL is the form error", () => {
    expect(loadFailure({ code: "XX000", message: "boom" }, values, [])).toEqual({ error: "save_failed", values });
    expect(loadFailure({ code: "P0001", message: "stale_record" }, values, ["note"])).toEqual({ error: "stale_record", values });
  });
});
