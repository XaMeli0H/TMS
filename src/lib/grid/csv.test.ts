import type { ColumnDef } from "./types";
import { CSV_BOM, toCsv } from "./csv";

type Row = { id: string; name: string; note: string };
const cols: ColumnDef<Row>[] = [
  { key: "name", header: "Name", cell: (r) => r.name, csv: (r) => r.name },
  { key: "note", header: "Note", cell: (r) => r.note, csv: (r) => r.note },
];

describe("toCsv", () => {
  it("quotes per RFC 4180 and neutralises formulas", () => {
    expect(toCsv(cols, [{ id: "1", name: 'A "quoted", name', note: "=SUM(A1)" }])).toBe(CSV_BOM + 'Name,Note\r\n"A ""quoted"", name",\'=SUM(A1)\r\n');
  });

  it("neutralises + - @ and quotes line breaks; a plain negative number stays a number", () => {
    const out = toCsv(cols, [{ id: "1", name: "+1", note: "-2" }, { id: "2", name: "@x", note: "a\nb" }]);
    expect(out).toBe(CSV_BOM + "Name,Note\r\n'+1,-2\r\n'@x,\"a\nb\"\r\n");
  });

  it("exempts exactly a plain decimal number (-?digits(.digits)?) from the formula guard", () => {
    const one = (note: string) => toCsv(cols, [{ id: "1", name: "x", note }]).slice(CSV_BOM.length).split("\r\n")[1];
    for (const n of ["-254", "-26", "0", "12", "-12.5", "3.25"]) expect(one(n)).toBe(`x,${n}`);
    // Everything else that starts like a formula keeps its apostrophe.
    expect(one("-2+3")).toBe("x,'-2+3");
    expect(one("-1e3")).toBe("x,'-1e3");
    expect(one("-.5")).toBe("x,'-.5");
    expect(one("- 2")).toBe("x,'- 2");
    expect(one("-SUM(A1)")).toBe("x,'-SUM(A1)");
    expect(one("+2")).toBe("x,'+2");
    expect(one("=2")).toBe("x,'=2");
    expect(one("@2")).toBe("x,'@2");
    expect(one("\t-2")).toBe("x,'\t-2");
    // A trailing line break is not a plain number: guarded, then quoted.
    expect(toCsv(cols, [{ id: "1", name: "x", note: "-2\n" }])).toBe(CSV_BOM + "Name,Note\r\nx,\"'-2\n\"\r\n");
  });

  it("falls back to a plain text or number cell, else empty", () => {
    const c: ColumnDef<Row>[] = [{ key: "a", header: "A", cell: (r) => r.name }, { key: "b", header: "B", cell: () => ({}) as never }];
    expect(toCsv(c, [{ id: "1", name: "x", note: "" }])).toBe(CSV_BOM + "A,B\r\nx,\r\n");
  });

  it("starts with the UTF-8 byte-order mark exactly once; the rest parses to the same rows", () => {
    const rows = [
      { id: "1", name: "Groveport, OH · 2026-11-18 14:00", note: "Café – dock 4" },
      { id: "2", name: "Zoë", note: "" },
    ];
    const out = toCsv(cols, rows);
    expect(CSV_BOM).toBe("\uFEFF");
    expect(out.startsWith(CSV_BOM)).toBe(true);
    expect(out.split(CSV_BOM)).toHaveLength(2);
    expect(out.charCodeAt(1)).toBe("N".charCodeAt(0));
    expect(out.slice(1)).toBe('Name,Note\r\n"Groveport, OH · 2026-11-18 14:00",Café – dock 4\r\nZoë,\r\n');
    // As bytes: EF BB BF, then the UTF-8 text.
    expect([...new TextEncoder().encode(out).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("the byte-order mark does not hide a formula in the first header or cell", () => {
    const c: ColumnDef<Row>[] = [{ key: "a", header: "=HYPERLINK(1)", cell: (r) => r.name, csv: (r) => r.name }];
    expect(toCsv(c, [{ id: "1", name: "=1+1", note: "" }])).toBe(CSV_BOM + "'=HYPERLINK(1)\r\n'=1+1\r\n");
  });
});

describe("toCsv: a column that exports as several fields (fix wave C-2)", () => {
  it("writes csvFields' headers and values in place of the column's own", () => {
    type R = { n: string };
    const cols: ColumnDef<R>[] = [
      { key: "a", header: "A", cell: (r) => r.n },
      {
        key: "b",
        header: "Shown",
        cell: () => "x",
        csvFields: [
          { header: "B (min)", value: (r) => `${r.n}1` },
          { header: "B stop", value: (r) => `${r.n}2` },
        ],
      },
    ];
    expect(toCsv(cols, [{ n: "q" }])).toBe(`${CSV_BOM}A,B (min),B stop\r\nq,q1,q2\r\n`);
  });
});
