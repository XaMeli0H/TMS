import { parseTrailerForm } from "./form";
import { TRAILER_LIST } from "./list";

describe("parseTrailerForm", () => {
  it("trims the unit number and reads the length in feet", () => {
    expect(parseTrailerForm({ unit_number: " 27734 ", status: "active", equipment_type: "dry_van", ownership: "owned", length_ft: "53" }, "2026-11-14")).toMatchObject({
      ok: true,
      value: { unit_number: "27734", length_ft: 53 },
    });
  });

  it("holds the inspection and registration expiry to a plausible range (ACC-6)", () => {
    expect(parseTrailerForm({ unit_number: "27734", status: "active", equipment_type: "dry_van", ownership: "owned", registration_expires_on: "1900-01-01" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { registration_expires_on: "date_out_of_range:1990-01-01:2056-11-14" },
    });
  });

  it("refuses an unknown status", () => {
    expect(parseTrailerForm({ unit_number: "27734", status: "on_hold", equipment_type: "dry_van", ownership: "owned" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { status: "invalid" },
    });
  });

  it("refuses an unknown equipment type and a length outside 10..60 ft", () => {
    expect(parseTrailerForm({ unit_number: "27734", status: "active", equipment_type: "tanker", ownership: "owned", length_ft: "61" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { equipment_type: "invalid", length_ft: "out_of_range" },
    }); // length 10..60
  });

  it("year may be at most next year in the room's calendar", () => {
    const base = { unit_number: "27734", status: "active", equipment_type: "reefer", ownership: "owned" };
    expect(parseTrailerForm({ ...base, year: "2028" }, "2026-11-14")).toMatchObject({ ok: false, fieldErrors: { year: "out_of_range" } });
    expect(parseTrailerForm({ ...base, year: "2027" }, "2026-11-14")).toMatchObject({ ok: true });
  });

  it("normalises a full trailer", () => {
    expect(
      parseTrailerForm(
        {
          unit_number: " r-5310 ",
          status: "needs_repair",
          equipment_type: "reefer",
          vin: "1jjv532d8kl123456",
          make: " Utility ",
          year: "2019",
          plate_number: "tr 4471",
          plate_state: "in",
          ownership: "operating_lease",
          vendor: "",
          length_ft: "53",
          annual_inspection_expires_on: "2027-02-01",
          registration_expires_on: "",
          notes: " Door seal ",
        },
        "2026-11-14",
      ),
    ).toEqual({
      ok: true,
      value: {
        unit_number: "R-5310",
        status: "needs_repair",
        equipment_type: "reefer",
        vin: "1JJV532D8KL123456",
        make: "Utility",
        year: 2019,
        plate_number: "TR 4471",
        plate_state: "IN",
        ownership: "operating_lease",
        vendor: null,
        length_ft: 53,
        annual_inspection_expires_on: "2027-02-01",
        registration_expires_on: null,
        notes: "Door seal",
      },
    });
  });
});

describe("TRAILER_LIST", () => {
  it("has a tab per status in order, then all and archived", () => {
    expect(Object.keys(TRAILER_LIST.tabs)).toEqual(["active", "needs_repair", "out_of_service", "for_sale", "inactive", "all", "archived"]);
  });
});

// ── Fix wave D, D-4 ──
describe("trailer VIN", () => {
  it("a VIN typed with spaces or in lower case is stored as the one VIN", () => {
    expect(parseTrailerForm({ unit_number: "27726", status: "active", equipment_type: "dry_van", ownership: "owned", vin: "1jjv532d8 kl123456" }, "2026-11-14")).toMatchObject({
      ok: true,
      value: { vin: "1JJV532D8KL123456" },
    });
  });
});
