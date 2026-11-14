import { TRUCKS_TABLE } from "@/lib/trucks/model";
import { fieldErrorFromPg } from "./pg-errors";

describe("fieldErrorFromPg (Review Focus 1, database side of the duplicate)", () => {
  it("maps a known unique index to its field", () => {
    expect(
      fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_unit_number_active_key"' }, TRUCKS_TABLE.constraints),
    ).toEqual({ field: "unit_number", code: "duplicate" });
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "other_key"' }, TRUCKS_TABLE.constraints)).toBeNull();
  });

  it("maps check and foreign-key violations to invalid; anything else to null", () => {
    const c = { trucks_vin_check: "vin" };
    expect(fieldErrorFromPg({ code: "23514", message: 'new row for relation "trucks" violates check constraint "trucks_vin_check"' }, c)).toEqual({ field: "vin", code: "invalid" });
    expect(fieldErrorFromPg({ code: "23503", message: 'insert or update on table "x" violates foreign key constraint "trucks_vin_check"' }, c)).toEqual({ field: "vin", code: "invalid" });
    expect(fieldErrorFromPg({ code: "42501", message: 'permission denied "trucks_vin_check"' }, c)).toBeNull();
    expect(fieldErrorFromPg({ message: "network" }, c)).toBeNull();
  });
});
