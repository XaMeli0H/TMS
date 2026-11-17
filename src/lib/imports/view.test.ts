import { cellErrorMessage, countOutcomes, countsText, separateNote, UNKNOWN_ID_NOTE } from "./view";

describe("countsText", () => {
  it("FL-10: names what happened to every row, zeros left out, no inflated skipped", () => {
    expect(countsText({ created: 1, filled: 1, updated: 0, same: 2, not_chosen: 1, conflict: 1, error: 3, failed: 0 })).toBe(
      "1 created · 1 filled · 2 already there · 1 not chosen · 1 conflict · 3 errors",
    );
    expect(countsText({ created: 2 })).toBe("2 created");
    expect(countsText({ conflict: 2, error: 1 })).toBe("2 conflicts · 1 error");
    expect(countsText({})).toBe("Nothing written");
  });

  it("an older run's stored counts still read as they did", () => {
    expect(countsText({ created: 1, filled: 1, updated: 0, skipped: 1, failed: 0 })).toBe("1 created · 1 filled · 1 skipped");
    expect(countsText({ created: "x", bogus: 4 } as Record<string, unknown>)).toBe("Nothing written");
  });

  it("counts outcomes, old ones included", () => {
    expect(countOutcomes([{ row: 2, outcome: "same", record: "a", record_id: null, reason: null }, { row: 3, outcome: "skipped", record: "b", record_id: null, reason: null }])).toMatchObject({ same: 1, skipped: 1, created: 0 });
  });
});

describe("cellErrorMessage", () => {
  it("FL-13: a choice lists its values; a time zone gives an example; flags and terms say what they take", () => {
    expect(cellErrorMessage("trucks", "ownership", "invalid")).toBe("Use one of: Owned, Financed, Operating lease, Trip lease, Owner-operator.");
    expect(cellErrorMessage("drivers", "driver_type", "invalid")).toBe("Use one of: Company, Owner-operator.");
    expect(cellErrorMessage("places", "timezone", "invalid")).toBe("Use a US time zone, for example Central.");
    expect(cellErrorMessage("places", "is_banned", "invalid")).toBe("Use Yes or No.");
    expect(cellErrorMessage("customers", "payment_terms_days", "invalid")).toBe("Use a number of days from 0 to 180, for example Net 30, or Due on receipt.");
    expect(cellErrorMessage("trucks", "vin", "invalid_vin")).not.toMatch(/Check this value/);
    expect(cellErrorMessage("drivers", "cdl_expires_on", "import_two_digit_year")).toBe("Use a 4-digit year, for example 01/15/2031.");
    // A number field that got no number: a sentence with an example, never the general "Check this value.".
    expect(cellErrorMessage("trucks", "year", "import_not_whole_number")).toBe("Enter a whole number, for example 2021.");
    expect(cellErrorMessage("trailers", "length_ft", "import_not_whole_number")).toBe("Enter a whole number, for example 48.");
    expect(cellErrorMessage("places", "lat", "import_not_number")).toBe("Enter a number, for example 41.8781.");
    expect(cellErrorMessage("places", "geofence_radius_m", "import_not_whole_number")).toBe("Enter a whole number, for example 300.");
  });

  it("the note of a new row kept apart from another of the same name", () => {
    expect(separateNote({ key: "name", rows: [5], by: "driver number" })).toBe("Same name as row 5; kept as a separate record because the driver number differs.");
  });

  it("the note of a foreign Record ID", () => {
    expect(UNKNOWN_ID_NOTE).toBe("The record ID in this row is not one of this company's records, so the row was matched by its other columns.");
  });
});
