import { parseHomeYardField, parseTrailerForm, trailerFormSchema } from "./form";
import { TRAILER_LIST, trailerFilters } from "./list";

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
        equipment_type_option_id: null,
        vin: "1JJV532D8KL123456",
        make: "Utility",
        year: 2019,
        plate_number: "TR 4471",
        plate_state: "IN",
        ownership: "operating_lease",
        ownership_option_id: null,
        vendor: null,
        length_ft: 53,
        annual_inspection_expires_on: "2027-02-01",
        registration_expires_on: null,
        registration_no_expiry: false,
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

// ── Fleet feedback (0032) ──
describe("0032: a trailer's own type and ownership name, step deck, no expiration date", () => {
  const base = { unit_number: "27726", status: "active", equipment_type: "dry_van", ownership: "owned" };
  const TYPE = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const OWN = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

  it("step deck is a preset; each picker maps a room's name to custom + its id, and a preset to no id", () => {
    expect(parseTrailerForm({ ...base, equipment_type: "step_deck" }, "2026-11-14")).toMatchObject({ ok: true, value: { equipment_type: "step_deck", equipment_type_option_id: null } });
    expect(parseTrailerForm({ ...base, equipment_type: `option:${TYPE}`, ownership: `option:${OWN}` }, "2026-11-14")).toMatchObject({
      ok: true,
      value: { equipment_type: "custom", equipment_type_option_id: TYPE, ownership: "custom", ownership_option_id: OWN },
    });
    expect(parseTrailerForm({ ...base, equipment_type: "custom", ownership: "option:nope" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { equipment_type: "invalid", ownership: "invalid" },
    });
  });

  it("No expiration date leaves the date empty and refuses one sent with it", () => {
    expect(parseTrailerForm({ ...base, registration_no_expiry: "on" }, "2026-11-14")).toMatchObject({ ok: true, value: { registration_no_expiry: true, registration_expires_on: null } });
    expect(parseTrailerForm({ ...base, registration_no_expiry: "on", registration_expires_on: "2028-05-01" }, "2026-11-14")).toEqual({
      ok: false,
      fieldErrors: { registration_expires_on: "registration_no_expiry_date" },
    });
  });
});

// ── Zones (0041): the trailer's home yard ──
describe("parseHomeYardField (0041)", () => {
  const YARD = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";

  it("a form without the field did not post it: the save leaves the stored value alone", () => {
    expect(parseHomeYardField({ unit_number: "27734" })).toEqual({ posted: false });
    expect(parseHomeYardField(new FormData())).toEqual({ posted: false });
  });

  it("None is no home yard, a yard's id is lower-cased, anything else is invalid", () => {
    expect(parseHomeYardField({ home_place_id: "" })).toEqual({ posted: true, value: null });
    expect(parseHomeYardField({ home_place_id: YARD.toUpperCase() })).toEqual({ posted: true, value: YARD });
    expect(parseHomeYardField({ home_place_id: "abc" })).toEqual({ posted: true, error: "invalid" });
    const form = new FormData();
    form.set("home_place_id", ` ${YARD} `);
    expect(parseHomeYardField(form)).toEqual({ posted: true, value: YARD });
    form.set("home_place_id", new Blob([YARD]));
    expect(parseHomeYardField(form)).toEqual({ posted: true, error: "invalid" });
  });

  it("is not in the schema the spreadsheet import reads, and parseTrailerForm never sets it", () => {
    expect(Object.keys(trailerFormSchema("2026-11-30"))).not.toContain("home_place_id");
    const r = parseTrailerForm({ unit_number: "27734", status: "active", equipment_type: "dry_van", ownership: "owned", home_place_id: YARD }, "2026-11-30");
    expect(r.ok && Object.hasOwn(r.value, "home_place_id")).toBe(false);
  });
});

describe("the home yard in the trailers list (0041)", () => {
  const A = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";
  const B = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const yards = [
    { id: A, label: "Demo Carrier Yard", archived: false },
    { id: B, label: "Yard FL", archived: false },
  ];

  it("reads the yard's name, kind and archive through the composite foreign key, and filters on the column", () => {
    expect(TRAILER_LIST.select.endsWith(", home_place_id, home_place:places!trailers_home_place_fk(name, zone_kind, archived_at)")).toBe(true);
    expect(TRAILER_LIST.filters.home_yard).toEqual({ column: "home_place_id" });
  });

  it("offers the Home yard filter only when there are yards to choose", () => {
    expect(trailerFilters({ trailerTypes: [], ownership: [], yards }).find((f) => f.key === "home_yard")).toEqual({
      key: "home_yard",
      label: "Home yard",
      type: "enum",
      options: [
        { value: A, label: "Demo Carrier Yard" },
        { value: B, label: "Yard FL" },
      ],
    });
    expect(trailerFilters({ trailerTypes: [], ownership: [], yards: [] }).map((f) => f.key)).toEqual(["equipment_type", "ownership"]);
    expect(trailerFilters({ trailerTypes: [], ownership: [] }).map((f) => f.key)).toEqual(["equipment_type", "ownership"]);
  });
});
