import { decodeCsv, detectDelimiter, parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads plain rows with CRLF or LF and no empty last row", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("drops the byte-order mark Excel writes", () => {
    expect(parseCsv("﻿Unit,VIN\n1031,")).toEqual([
      ["Unit", "VIN"],
      ["1031", ""],
    ]);
  });

  it("keeps quotes, separators and line breaks inside quoted fields", () => {
    expect(parseCsv('Name,Notes\n"Acme, Inc.","He said ""hi""\nsecond line"\n')).toEqual([
      ["Name", "Notes"],
      ["Acme, Inc.", 'He said "hi"\nsecond line'],
    ]);
  });

  it("keeps empty fields and a trailing empty field", () => {
    expect(parseCsv("a,,c,\n")).toEqual([["a", "", "c", ""]]);
    expect(parseCsv("")).toEqual([]);
  });

  it("reads semicolon files (European Excel) and tab files", () => {
    expect(parseCsv("Unit;Make\n1031;Volvo\n")).toEqual([
      ["Unit", "Make"],
      ["1031", "Volvo"],
    ]);
    expect(parseCsv("Unit\tMake\n1031\tVolvo")).toEqual([
      ["Unit", "Make"],
      ["1031", "Volvo"],
    ]);
  });

  it("a quote inside an unquoted field is just a character", () => {
    expect(parseCsv('12" pipe,x')).toEqual([['12" pipe', "x"]]);
  });
});

describe("detectDelimiter", () => {
  it("counts only the first line, outside quotes", () => {
    expect(detectDelimiter('"a;b;c",d\n1;2;3;4;5')).toBe(",");
    expect(detectDelimiter("a;b;c\n1,2")).toBe(";");
    expect(detectDelimiter("a\tb\tc")).toBe("\t");
    expect(detectDelimiter("single")).toBe(",");
  });
});

describe("decodeCsv", () => {
  it("reads UTF-8, falls back to Windows-1252, and refuses binary", () => {
    expect(decodeCsv(new TextEncoder().encode("Café,1"))).toBe("Café,1");
    expect(decodeCsv(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
    expect(decodeCsv(new Uint8Array([0x50, 0x00, 0x01]))).toBeNull();
  });
});
