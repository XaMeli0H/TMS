import { placePrefill } from "./prefill";

describe("placePrefill", () => {
  it("nothing without parameters", () => {
    expect(placePrefill({})).toEqual({});
    expect(placePrefill({ new: "1" })).toEqual({});
  });

  it("both coordinates, rounded to 6 decimals, or neither", () => {
    expect(placePrefill({ lat: "41.87810049", lng: "-87.6298" })).toEqual({ lat: "41.8781", lng: "-87.6298" });
    expect(placePrefill({ lat: "41.8781" })).toEqual({});
    expect(placePrefill({ lng: "-87.6298" })).toEqual({});
  });

  it("drops coordinates outside the form's range or that are not plain numbers", () => {
    expect(placePrefill({ lat: "10", lng: "-87" })).toEqual({});
    expect(placePrefill({ lat: "41", lng: "12" })).toEqual({});
    expect(placePrefill({ lat: "4e1", lng: "-87" })).toEqual({});
    expect(placePrefill({ lat: "", lng: "" })).toEqual({});
    expect(placePrefill({ lat: ["41.5", "42"], lng: "-88" })).toEqual({ lat: "41.5", lng: "-88" });
  });

  it("the label is the name; a street, city, state and ZIP are taken from it", () => {
    expect(placePrefill({ label: "1200 W Main St, Joliet, IL, 60431, USA" })).toEqual({ name: "1200 W Main St, Joliet, IL, 60431, USA", address_line1: "1200 W Main St", city: "Joliet", state: "IL", zip: "60431" });
    expect(placePrefill({ label: "Joliet, IL" })).toEqual({ name: "Joliet, IL", city: "Joliet", state: "IL" });
    expect(placePrefill({ label: "I-80 W, near Joliet, IL" })).toEqual({ name: "I-80 W, near Joliet, IL", address_line1: "I-80 W", city: "Joliet", state: "IL" });
    // The telematics label without a comma before "near" (live map, 0032 feedback).
    expect(placePrefill({ label: "I-90 W near Chicago, IL" })).toEqual({ name: "I-90 W near Chicago, IL", address_line1: "I-90 W", city: "Chicago", state: "IL" });
  });

  it("a label without a US state is only the name; a blank or too long one is nothing", () => {
    expect(placePrefill({ label: "  I-80   W " })).toEqual({ name: "I-80 W" });
    expect(placePrefill({ label: "Toronto, ON" })).toEqual({ name: "Toronto, ON" });
    expect(placePrefill({ label: "   " })).toEqual({});
    expect(placePrefill({ label: "x".repeat(201) })).toEqual({});
  });
});
