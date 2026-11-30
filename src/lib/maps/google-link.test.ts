import { googleMapsHref } from "./google-link";

describe("googleMapsHref", () => {
  it("builds a search link with lat,lng", () => {
    expect(googleMapsHref(41.52, -88.08)).toBe("https://www.google.com/maps/search/?api=1&query=41.52,-88.08");
  });
  it("rounds to 6 decimals", () => {
    expect(googleMapsHref(41.12345678, -88.98765432)).toBe("https://www.google.com/maps/search/?api=1&query=41.123457,-88.987654");
  });
  it("keeps the sign and handles zero", () => {
    expect(googleMapsHref(-33.5, 0)).toBe("https://www.google.com/maps/search/?api=1&query=-33.5,0");
  });
});
