import { invoiceNumber, nextInvoiceSequence } from "./number";

describe("invoice number (INV- + the load's number; -2, -3 after a void)", () => {
  it("the first invoice carries no suffix; a reissue carries its sequence", () => {
    expect(invoiceNumber("2611-00012", 1)).toBe("INV-2611-00012");
    expect(invoiceNumber("2611-00012", 2)).toBe("INV-2611-00012-2");
    expect(invoiceNumber("2611-00012", 3)).toBe("INV-2611-00012-3");
    expect(invoiceNumber("2611-100000", 10)).toBe("INV-2611-100000-10");
  });
  it("matches the table's check", () => {
    const check = /^INV-\d{4}-\d{5,}(-[1-9]\d*)?$/;
    for (const n of [1, 2, 9, 10, 11]) expect(invoiceNumber("2611-00012", n)).toMatch(check);
  });
  it("refuses a malformed load number or sequence", () => {
    expect(() => invoiceNumber("ABC", 1)).toThrow(RangeError);
    expect(() => invoiceNumber("2611-00012", 0)).toThrow(RangeError);
    expect(() => invoiceNumber("2611-00012", 1.5)).toThrow(RangeError);
  });
  it("the next sequence counts the invoices voided before", () => {
    expect(nextInvoiceSequence(0)).toBe(1);
    expect(nextInvoiceSequence(2)).toBe(3);
    expect(nextInvoiceSequence(-1)).toBe(1);
  });
});
