import { isProductName, roomOnProduct } from "./room-phrase";

describe("roomOnProduct", () => {
  it("names the room on the product", () => {
    expect(roomOnProduct("Demo Freight")).toBe("Demo Freight on TMS");
    expect(roomOnProduct("TMS Freight")).toBe("TMS Freight on TMS");
  });

  it("does not repeat the product when the room is named like it", () => {
    for (const room of ["TMS", "tms", "T.M.S.", "T M S"]) {
      expect(isProductName(room)).toBe(true);
      expect(roomOnProduct(room)).toBe("TMS");
    }
    expect(isProductName("TMS 2")).toBe(false);
    expect(isProductName("")).toBe(false);
  });
});
