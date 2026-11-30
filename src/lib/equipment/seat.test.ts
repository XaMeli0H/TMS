import { SEATS, isSeat, seatLabel, seatRefusal } from "./seat";

describe("seatRefusal", () => {
  it("refuses a co seat while the truck has no open primary seat", () => {
    expect(seatRefusal({ seat: "co", primaryOpen: false })).toBe("seat_primary_required");
  });
  it("allows a co seat next to an open primary seat", () => {
    expect(seatRefusal({ seat: "co", primaryOpen: true })).toBeNull();
  });
  it("always allows the primary seat", () => {
    expect(seatRefusal({ seat: "primary", primaryOpen: false })).toBeNull();
    expect(seatRefusal({ seat: "primary", primaryOpen: true })).toBeNull();
  });
});

describe("seats", () => {
  it("lists primary first and labels both", () => {
    expect(SEATS).toEqual(["primary", "co"]);
    expect(seatLabel("primary")).toBe("Driver");
    expect(seatLabel("co")).toBe("Co-driver");
  });
  it("recognises only the two seats", () => {
    expect(isSeat("co")).toBe(true);
    expect(isSeat("team")).toBe(false);
    expect(isSeat(undefined)).toBe(false);
  });
});
