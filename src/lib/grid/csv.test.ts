import type { ColumnDef } from "./types";
import { toCsv } from "./csv";

type Row = { id: string; name: string; note: string };
const cols: ColumnDef<Row>[] = [
  { key: "name", header: "Name", cell: (r) => r.name, csv: (r) => r.name },
  { key: "note", header: "Note", cell: (r) => r.note, csv: (r) => r.note },
];

describe("toCsv", () => {
  it("quotes per RFC 4180 and neutralises formulas", () => {
    expect(toCsv(cols, [{ id: "1", name: 'A "quoted", name', note: "=SUM(A1)" }])).toBe('Name,Note\r\n"A ""quoted"", name",\'=SUM(A1)\r\n');
  });

  it("neutralises + - @ and quotes line breaks", () => {
    const out = toCsv(cols, [{ id: "1", name: "+1", note: "-2" }, { id: "2", name: "@x", note: "a\nb" }]);
    expect(out).toBe("Name,Note\r\n'+1,'-2\r\n'@x,\"a\nb\"\r\n");
  });

  it("falls back to a plain text or number cell, else empty", () => {
    const c: ColumnDef<Row>[] = [{ key: "a", header: "A", cell: (r) => r.name }, { key: "b", header: "B", cell: () => ({}) as never }];
    expect(toCsv(c, [{ id: "1", name: "x", note: "" }])).toBe("A,B\r\nx,\r\n");
  });
});
