import { customerOption, driverOption, filterOptions, normalizePickerQuery, PICKER_LIMIT, placeOption, unitOption } from "./pickers";
import type { PlaceOption } from "./types";

const dock: PlaceOption = {
  id: "p1",
  name: "Midwest Cold Storage",
  city: "Joliet",
  state: "IL",
  zip: "60431",
  timezone: "America/Chicago",
  lat: 41.52,
  lng: -88.08,
  is_banned: false,
};
const units = [
  unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" }),
  unitOption({ id: "2", unit_number: "1042", holder_name: null }),
  unitOption({ id: "3", unit_number: "1033", holder_name: null }),
];

describe("normalizePickerQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizePickerQuery("  tql   logistics ")).toBe("tql logistics");
    expect(normalizePickerQuery("a\t\n b")).toBe("a b");
    expect(normalizePickerQuery("   ")).toBe("");
  });

  it("caps the length at 60 characters, without a trailing space", () => {
    expect(normalizePickerQuery("x".repeat(100))).toHaveLength(60);
    expect(normalizePickerQuery(`${"a".repeat(59)} b`)).toBe("a".repeat(59));
  });

  it("keeps LIKE wildcards literally: the database escapes them", () => {
    expect(normalizePickerQuery(" 100%  fr_t \\ ")).toBe("100% fr_t \\");
  });
});

describe("filterOptions", () => {
  it("matches the label by substring, case-insensitive", () => {
    expect(filterOptions(units, "104").map((o) => o.label)).toEqual(["1041", "1042"]);
  });

  it("searches the detail too", () => {
    expect(filterOptions(units, "marcus").map((o) => o.label)).toEqual(["1041"]);
  });

  it("an empty or blank query keeps every option, up to the limit", () => {
    expect(filterOptions(units, "  ").map((o) => o.label)).toEqual(["1041", "1042", "1033"]);
    const many = Array.from({ length: 50 }, (_, i) => ({ value: String(i), label: `Unit ${i}` }));
    expect(filterOptions(many, "")).toHaveLength(PICKER_LIMIT);
    expect(filterOptions(many, "unit")).toHaveLength(PICKER_LIMIT);
  });

  it("normalizes the query first and treats wildcards literally", () => {
    const opts = [
      { value: "a", label: "100% Freight" },
      { value: "b", label: "1000 Freight" },
    ];
    expect(filterOptions(opts, "  100%   fr ").map((o) => o.value)).toEqual(["a"]);
    expect(filterOptions(opts, "1_0").map((o) => o.value)).toEqual([]);
  });
});

describe("option helpers", () => {
  it("customerOption: name, MC number as detail", () => {
    expect(customerOption({ id: "c", name: "TQL", mc_number: "411122" })).toMatchObject({ value: "c", label: "TQL", detail: "MC 411122" });
    expect(customerOption({ id: "c", name: "TQL", mc_number: null })).toEqual({ value: "c", label: "TQL" });
  });

  it("placeOption: city line as detail, banned flagged in the bad tone, the whole place as data", () => {
    expect(placeOption({ ...dock, city: "Chicago", state: "IL", zip: "60607", is_banned: true })).toMatchObject({ detail: "Chicago, IL 60607 · banned", tone: "bad" });
    const ok = placeOption(dock);
    expect(ok).toMatchObject({ value: "p1", label: "Midwest Cold Storage", detail: "Joliet, IL 60431", data: dock });
    expect(ok.tone).toBeUndefined();
    expect(placeOption({ ...dock, zip: null }).detail).toBe("Joliet, IL");
    // Serialisable: it crosses the server→client boundary.
    expect(JSON.parse(JSON.stringify(ok))).toEqual(ok);
  });

  it("driverOption: name, driver number as detail", () => {
    expect(driverOption({ id: "d", name: "Marcus Hill", driver_number: "D-101", truck_id: null, trailer_id: null })).toEqual({ value: "d", label: "Marcus Hill", detail: "D-101" });
  });

  it("unitOption: unit number, holder as detail", () => {
    expect(unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" })).toEqual({ value: "1", label: "1041", detail: "Marcus Hill" });
    expect(unitOption({ id: "2", unit_number: "1042", holder_name: null })).toEqual({ value: "2", label: "1042" });
  });
});
