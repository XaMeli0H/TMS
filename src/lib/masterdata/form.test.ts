import { formValues, parseForm, savedRecordHref } from "./form";

// Review Focus 1 (normalisation) and state typos: values are contract.
const s = {
  unit: { kind: "code", required: true, max: 20 },
  st: { kind: "state" },
  y: { kind: "int", min: 1980, max: 2027 },
  odo: { kind: "decimal", min: 0, max: 9999999, scale: 1 },
  vin: { kind: "vin" },
  d: { kind: "date" },
  ph: { kind: "phone" },
  tg: { kind: "tags", maxItems: 3, maxLength: 20 },
} as const;

describe("parseForm", () => {
  it("normalises valid input", () => {
    expect(
      parseForm({ unit: " t-1041 ", st: " il ", y: "2022", odo: "412,345.67", vin: "1fujhhdr2nlmk1234", d: "2027-02-28", ph: "(312) 555-0143", tg: "Dock, dock , Night" }, s),
    ).toEqual({ ok: true, value: { unit: "T-1041", st: "IL", y: 2022, odo: 412345.7, vin: "1FUJHHDR2NLMK1234", d: "2027-02-28", ph: "+13125550143", tg: ["dock", "night"] } });
  });

  it("reports one code per bad field", () => {
    expect(parseForm({ unit: "", st: "ILL", y: "1979", odo: "-1", vin: "1FUJHHDR2NLMK123O", d: "2027-02-30", ph: "555-0143", tg: "" }, s)).toEqual({
      ok: false,
      fieldErrors: { unit: "required", st: "invalid_state", y: "out_of_range", odo: "out_of_range", vin: "invalid_vin", d: "invalid_date", ph: "invalid_phone" },
    });
    expect(parseForm({ unit: "10 41", st: "XX" }, s)).toMatchObject({ ok: false, fieldErrors: { unit: "invalid", st: "invalid_state" } });
  });

  it("turns empty optional fields into null (tags into [])", () => {
    expect(parseForm({ unit: "1041", st: "", y: "", odo: "", vin: "", d: "", ph: "", tg: "" }, s)).toMatchObject({
      ok: true,
      value: { st: null, y: null, odo: null, vin: null, d: null, ph: null, tg: [] },
    });
  });

  it("covers the remaining kinds", () => {
    const t = {
      name: { kind: "text", max: 5 },
      kind: { kind: "enum", values: ["a", "b"], required: true },
      mail: { kind: "email" },
      zip: { kind: "zip" },
      mc: { kind: "digits", max: 8 },
      ref: { kind: "uuid" },
      ok: { kind: "bool" },
      off: { kind: "bool" },
      tags: { kind: "tags", maxItems: 2, maxLength: 4 },
      y: { kind: "int", min: 0, max: 10 },
    } as const;
    expect(
      parseForm(
        { name: "  Ab ", kind: "b", mail: " A@B.co ", zip: "60601-1234", mc: "012345", ref: "00000000-0000-4000-8000-00000000000A", ok: "on", off: "", tags: "x,y", y: "3" },
        t,
      ),
    ).toEqual({ ok: true, value: { name: "Ab", kind: "b", mail: "a@b.co", zip: "60601-1234", mc: "012345", ref: "00000000-0000-4000-8000-00000000000a", ok: true, off: false, tags: ["x", "y"], y: 3 } });
    expect(parseForm({ name: "Too long", kind: "c", mail: "a@b", zip: "6060", mc: "12a", ref: "x", tags: "a,b,c", y: "2.5" }, t)).toEqual({
      ok: false,
      fieldErrors: { name: "too_long", kind: "invalid", mail: "invalid_email", zip: "invalid_zip", mc: "invalid", ref: "invalid", tags: "too_long", y: "invalid" },
    });
    expect(parseForm({ kind: "" }, t)).toMatchObject({ ok: false, fieldErrors: { kind: "required" } });
    expect(parseForm({ kind: "a", tags: "toolong" }, t)).toMatchObject({ ok: false, fieldErrors: { tags: "too_long" } });
  });

  it("reads FormData and ignores files", () => {
    const f = new FormData();
    f.set("unit", "1041");
    f.set("st", new File(["x"], "x.txt"));
    expect(parseForm(f, s)).toMatchObject({ ok: true, value: { unit: "1041", st: null } });
  });
});

describe("formValues", () => {
  it("keeps the posted strings, without Next's action fields or files", () => {
    const f = new FormData();
    f.set("unit_number", " 1041 ");
    f.set("$ACTION_ID_abc", "");
    f.set("file", new File(["x"], "x.txt"));
    expect(formValues(f)).toEqual({ unit_number: " 1041 " });
  });
});

describe("savedRecordHref", () => {
  it("returns to the list with the record open and the dialog closed", () => {
    expect(savedRecordHref("/trucks?tab=all&edit=x&new=1", "/trucks", "abc")).toBe("/trucks?tab=all&id=abc");
  });
  it("falls back to the entity's list for a foreign or off-site target", () => {
    expect(savedRecordHref("//evil.com/trucks", "/trucks", "abc")).toBe("/trucks?id=abc");
    expect(savedRecordHref("/settings/profile", "/trucks", "abc")).toBe("/trucks?id=abc");
    expect(savedRecordHref(null, "/trucks", "abc")).toBe("/trucks?id=abc");
  });
});
