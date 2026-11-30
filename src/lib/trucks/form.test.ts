import { errorMessage } from "@/lib/errors/messages";
import { fieldErrorFromPg } from "@/lib/masterdata/pg-errors";
import { TRAILERS_TABLE } from "@/lib/trailers/model";
import { parseTrailerForm } from "@/lib/trailers/form";
import { compactVin, MAC_INPUT_MAX, parseTruckForm, restoreTruckRefusal, restoreVinRefusal, VIN_INPUT_MAX, withTruckTaken, withVinTaken } from "./form";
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
        ownership_option_id: null,
        vendor: null,
        odometer_mi: 412345.6,
        annual_inspection_expires_on: "2027-03-04",
        registration_expires_on: null,
        registration_no_expiry: false,
        external_vehicle_id: null,
        eld_mac_address: null,
        toll_device_number: null,
        notes: "Left mirror",
        safety_notes: null,
      },
    });
  });

  it("keeps the safety notes trimmed, empty as null, and refuses more than 2000 characters (0040)", () => {
    const base = { unit_number: "1041", status: "active", ownership: "owned" };
    const parsed = (v: string) => parseTruckForm({ ...base, safety_notes: v }, "2026-11-14");
    expect(parsed("  Brake check monthly ")).toMatchObject({ ok: true, value: { safety_notes: "Brake check monthly" } });
    expect(parsed("  ")).toMatchObject({ ok: true, value: { safety_notes: null } });
    expect(parsed("x".repeat(2001)).ok).toBe(false);
  });
});

// ── Fleet feedback (0032): own ownership names, no expiration date, ELD and toll device ──
describe("0032: a truck's own ownership name, no expiration date, ELD MAC and toll device", () => {
  const base = { unit_number: "1041", status: "active", ownership: "owned" };
  const OPT = "0B3D3C1E-6E2A-4F4B-9C1D-2A1B3C4D5E6F";

  it("the ownership picker is a preset (no option) or a room's name (custom + its id); 'custom' itself and a bad id are refused", () => {
    expect(parseTruckForm(base, "2026-11-14")).toMatchObject({ ok: true, value: { ownership: "owned", ownership_option_id: null } });
    expect(parseTruckForm({ ...base, ownership: `option:${OPT}` }, "2026-11-14")).toMatchObject({ ok: true, value: { ownership: "custom", ownership_option_id: OPT.toLowerCase() } });
    for (const bad of ["custom", "option:", "option:12345", "rented", `option:${OPT}x`]) {
      expect(parseTruckForm({ ...base, ownership: bad }, "2026-11-14"), bad).toEqual({ ok: false, fieldErrors: { ownership: "invalid" } });
    }
    expect(parseTruckForm({ ...base, ownership: "" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { ownership: "required" } });
  });

  it("No expiration date: the date stays empty; a date sent with the box is refused under the date, with every other error", () => {
    expect(parseTruckForm({ ...base, registration_no_expiry: "on" }, "2026-11-14")).toMatchObject({ ok: true, value: { registration_no_expiry: true, registration_expires_on: null } });
    expect(parseTruckForm({ ...base, registration_no_expiry: "on", registration_expires_on: "2027-01-01" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { registration_expires_on: "registration_no_expiry_date" },
    });
    expect(parseTruckForm({ ...base, status: "parked", registration_no_expiry: "on", registration_expires_on: "2090-01-01" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { status: "invalid", registration_expires_on: "registration_no_expiry_date" },
    });
    // Without the box a real date still keeps to 1990 … today + 30 years.
    expect(parseTruckForm({ ...base, registration_expires_on: "2060-01-01" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { registration_expires_on: "date_out_of_range:1990-01-01:2056-11-14" } });
    expect(parseTruckForm({ ...base, registration_expires_on: "2027-01-01" }, "2026-11-14")).toMatchObject({ ok: true, value: { registration_no_expiry: false, registration_expires_on: "2027-01-01" } });
    expect(errorMessage("registration_no_expiry_date")).toBe("Clear the date, or untick No expiration date.");
  });

  it("the ELD MAC address is stored as six upper-case pairs with colons, however it was typed", () => {
    for (const mac of ["001a2b3c4d5e", "00-1A-2B-3C-4D-5E", "00:1a:2b:3c:4d:5e", " 00 1A 2B 3C 4D 5E ", "001A.2B3C.4D5E"]) {
      expect(parseTruckForm({ ...base, eld_mac_address: mac }, "2026-11-14"), mac).toMatchObject({ ok: true, value: { eld_mac_address: "00:1A:2B:3C:4D:5E" } });
    }
    for (const bad of ["001a2b3c4d", "00:1A:2B:3C:4D:5E:6F", "00:1G:2B:3C:4D:5E", "x".repeat(41)]) {
      expect(parseTruckForm({ ...base, eld_mac_address: bad }, "2026-11-14"), bad).toEqual({ ok: false, fieldErrors: { eld_mac_address: "invalid_mac" } });
    }
    expect(parseTruckForm({ ...base, eld_mac_address: " " }, "2026-11-14")).toMatchObject({ ok: true, value: { eld_mac_address: null } });
    expect(MAC_INPUT_MAX).toBeGreaterThanOrEqual(" 00 - 1A - 2B - 3C - 4D - 5E ".length);
  });

  it("the toll device number is upper-cased without spaces and keeps to the database's pattern", () => {
    expect(parseTruckForm({ ...base, toll_device_number: " 014 0000 001 " }, "2026-11-14")).toMatchObject({ ok: true, value: { toll_device_number: "0140000001" } });
    expect(parseTruckForm({ ...base, toll_device_number: "ez-12ab" }, "2026-11-14")).toMatchObject({ ok: true, value: { toll_device_number: "EZ-12AB" } });
    for (const bad of ["12/34", "1".repeat(31), "AB_12"]) {
      expect(parseTruckForm({ ...base, toll_device_number: bad }, "2026-11-14"), bad).toEqual({ ok: false, fieldErrors: { toll_device_number: "invalid_toll_device" } });
    }
  });

  it("a duplicate ELD or toll device says which, under its field; restoring says so too", () => {
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_eld_mac_address_active_key"' }, TRUCKS_TABLE.constraints)).toEqual({ field: "eld_mac_address", code: "duplicate" });
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "trucks_toll_device_number_active_key"' }, TRUCKS_TABLE.constraints)).toEqual({ field: "toll_device_number", code: "duplicate" });
    expect(withTruckTaken({ fieldErrors: { eld_mac_address: "duplicate", toll_device_number: "duplicate", vin: "duplicate" } })).toEqual({
      fieldErrors: { eld_mac_address: "eld_mac_taken", toll_device_number: "toll_device_taken", vin: "vin_taken_truck" },
    });
    const other = { fieldErrors: { unit_number: "duplicate" } };
    expect(withTruckTaken(other)).toEqual(other);
    expect(withTruckTaken({ error: "save_failed" })).toEqual({ error: "save_failed" });
    expect(restoreTruckRefusal({ fieldErrors: { eld_mac_address: "duplicate" } }, false)).toBe("restore_duplicate_eld_mac");
    expect(restoreTruckRefusal({ fieldErrors: { toll_device_number: "duplicate" } }, false)).toBe("restore_duplicate_toll_device");
    expect(restoreTruckRefusal({ fieldErrors: { vin: "duplicate" } }, false)).toBe("restore_duplicate_vin_truck");
    expect(restoreTruckRefusal({ fieldErrors: { vin: "duplicate" } }, true)).toBeNull();
    expect(restoreTruckRefusal({ fieldErrors: { unit_number: "duplicate" } }, false)).toBeNull();
    expect(errorMessage("toll_device_taken")).toBe("Another truck has this toll device.");
    expect(errorMessage("eld_mac_taken")).toBe("Another truck has this ELD MAC address.");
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
