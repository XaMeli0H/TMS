import { errorMessage } from "@/lib/errors/messages";
import { fieldErrorFromPg } from "@/lib/masterdata/pg-errors";
import { TRAILERS_TABLE } from "@/lib/trailers/model";
import { parseTrailerForm } from "@/lib/trailers/form";
import { compactVin, parseTruckForm, restoreVinRefusal, VIN_INPUT_MAX, withVinTaken } from "./form";
import { TRUCKS_TABLE } from "./model";

describe("parseTruckForm", () => {
  it("year may be at most next year in the room's calendar", () => {
    expect(parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", year: "2028" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { year: "out_of_range" },
    }); // max = year(today) + 1
    expect(parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", year: "2027" }, "2026-11-14")).toMatchObject({ ok: true });
  });

  it("holds the inspection and registration expiry to 1990 … today + 30 years, with every other error (ACC-6)", () => {
    expect(parseTruckForm({ unit_number: "1041", status: "parked", ownership: "owned", annual_inspection_expires_on: "1900-01-01", registration_expires_on: "2060-01-01" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { status: "invalid", annual_inspection_expires_on: "date_out_of_range:1990-01-01:2056-11-14", registration_expires_on: "date_out_of_range:1990-01-01:2056-11-14" },
    });
    expect(errorMessage("date_out_of_range:1990-01-01:2056-11-14")).toBe("Check the year: use a date between Jan 1, 1990 and Nov 14, 2056.");
  });

  it("refuses an unknown status", () => {
    expect(parseTruckForm({ unit_number: "1041", status: "parked", ownership: "owned" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { status: "invalid" },
    });
  });

  it("fix wave 1115, item 5: an odometer that is not a number gets the miles sentence", () => {
    const r = parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", odometer_mi: "abc1.2.3" }, "2026-11-14");
    expect(r).toMatchObject({ ok: false, fieldErrors: { odometer_mi: "invalid_miles" } });
    expect(errorMessage("invalid_miles")).toBe("Enter miles as a number such as 412,300.");
  });

  it("normalises a full truck", () => {
    expect(
      parseTruckForm(
        {
          unit_number: " t-1041 ",
          status: "needs_repair",
          vin: "1fujhhdr2nlmk1234",
          make: " Freightliner ",
          model: "Cascadia",
          year: "2022",
          plate_number: "p 1234",
          plate_state: "il",
          ownership: "financed",
          vendor: "",
          odometer_mi: "412,345.6",
          annual_inspection_expires_on: "2027-03-04",
          registration_expires_on: "",
          external_vehicle_id: "",
          notes: " Left mirror ",
        },
        "2026-11-14",
      ),
    ).toEqual({
      ok: true,
      value: {
        unit_number: "T-1041",
        status: "needs_repair",
        vin: "1FUJHHDR2NLMK1234",
        make: "Freightliner",
        model: "Cascadia",
        year: 2022,
        plate_number: "P 1234",
        plate_state: "IL",
        ownership: "financed",
        vendor: null,
        odometer_mi: 412345.6,
        annual_inspection_expires_on: "2027-03-04",
        registration_expires_on: null,
        external_vehicle_id: null,
        notes: "Left mirror",
      },
    });
  });
});

// ── Fix wave D, D-4: a VIN is one vehicle ──
describe("VIN: spaces and case do not make another VIN; the unique key's refusal names the kind", () => {
  const base = { unit_number: "XD-T2", status: "active", ownership: "owned" };

  it("a VIN typed with spaces or in lower case is stored as the one VIN", () => {
    expect(parseTruckForm({ ...base, vin: " 1fu jhh dr2 nlm k1234 " }, "2026-11-14")).toMatchObject({ ok: true, value: { vin: "1FUJHHDR2NLMK1234" } });
    const fd = new FormData();
    for (const [k, v] of Object.entries({ ...base, vin: "1FUJHHDR2 NLMK1234" })) fd.set(k, v);
    expect(parseTruckForm(fd, "2026-11-14")).toMatchObject({ ok: true, value: { vin: "1FUJHHDR2NLMK1234", unit_number: "XD-T2" } });
    expect(parseTruckForm({ ...base, vin: "   " }, "2026-11-14")).toMatchObject({ ok: true, value: { vin: null } });
  });

  it("compactVin leaves other fields and a VIN without spaces alone", () => {
    const rec = { ...base, vin: "1FUJHHDR2NLMK1234", notes: "a  b" };
    expect(compactVin(rec)).toBe(rec);
    expect(compactVin({ ...rec, vin: "1FU JHH" })).toEqual({ ...rec, vin: "1FUJHH" });
  });

  it("the database's duplicate on the VIN key becomes the sentence of the kind, under the VIN field", () => {
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_vin_active_key"' }, TRUCKS_TABLE.constraints)).toEqual({ field: "vin", code: "duplicate" });
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trailers_vin_active_key"' }, TRAILERS_TABLE.constraints)).toEqual({ field: "vin", code: "duplicate" });
    expect(withVinTaken({ fieldErrors: { vin: "duplicate" } }, "vin_taken_truck")).toEqual({ fieldErrors: { vin: "vin_taken_truck" } });
    expect(errorMessage("vin_taken_truck")).toBe("Another truck has this VIN.");
    expect(errorMessage("vin_taken_trailer")).toBe("Another trailer has this VIN.");
    const other = { fieldErrors: { unit_number: "duplicate" } };
    expect(withVinTaken(other, "vin_taken_truck")).toBe(other);
  });

  it("restoring a unit whose VIN another live unit has is refused with its own sentence; archiving is not", () => {
    const taken = { fieldErrors: { vin: "duplicate" } };
    expect(restoreVinRefusal(taken, false, "restore_duplicate_vin_truck")).toBe("restore_duplicate_vin_truck");
    expect(restoreVinRefusal(taken, true, "restore_duplicate_vin_truck")).toBeNull();
    expect(restoreVinRefusal({ fieldErrors: { unit_number: "duplicate" } }, false, "restore_duplicate_vin_truck")).toBeNull();
    expect(errorMessage("restore_duplicate_vin_truck")).toBe("Another active truck already uses this VIN. Change or archive it first, then restore.");
    expect(errorMessage("restore_duplicate_vin_trailer")).toBe("Another active trailer already uses this VIN. Change or archive it first, then restore.");
  });
});

// ── Stream R (R-7): a VIN pasted with spaces and dashes ──
describe("a pasted VIN is normalised before it is checked (R-7)", () => {
  const base = { unit_number: "XD-T2", status: "active", ownership: "owned" };
  it("spaces and dashes inside, spaces around: removed, upper-cased, then validated", () => {
    for (const vin of ["1fuj gldr5 csbk1234", " 1FUJGLDR5CSBK1234 ", "1FUJ-GLDR5-CSBK-1234", " 1fuj - gldr5 csbk1234\t"]) {
      expect(parseTruckForm({ ...base, vin }, "2026-11-14"), vin).toMatchObject({ ok: true, value: { vin: "1FUJGLDR5CSBK1234" } });
      expect(parseTrailerForm({ unit_number: "R1", status: "active", equipment_type: "dry_van", ownership: "owned", vin }, "2026-11-14"), vin).toMatchObject({ ok: true, value: { vin: "1FUJGLDR5CSBK1234" } });
    }
    expect(compactVin({ vin: "1FU-JHH" })).toEqual({ vin: "1FUJHH" });
    // A wrong VIN is still refused for what it is.
    expect(parseTruckForm({ ...base, vin: "1FUJ GLDR5 CSBK123" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { vin: "invalid_vin" } });
  });
  it("the inputs leave room for what people paste", () => {
    expect(VIN_INPUT_MAX).toBeGreaterThanOrEqual(" 1FUJ-GLDR5-CSBK-1234 ".length);
  });
});
