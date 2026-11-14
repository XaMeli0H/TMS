import { parseTruckForm } from "./form";

describe("parseTruckForm", () => {
  it("year may be at most next year in the room's calendar", () => {
    expect(parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", year: "2028" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { year: "out_of_range" },
    }); // max = year(today) + 1
    expect(parseTruckForm({ unit_number: "1041", status: "active", ownership: "owned", year: "2027" }, "2026-11-14")).toMatchObject({ ok: true });
  });

  it("refuses an unknown status", () => {
    expect(parseTruckForm({ unit_number: "1041", status: "parked", ownership: "owned" }, "2026-11-14")).toMatchObject({
      ok: false,
      fieldErrors: { status: "invalid" },
    });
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
