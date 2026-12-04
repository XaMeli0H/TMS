import { parseFileDetails, parseLink } from "./form";

const TODAY = "2026-12-02";
const ID = "55555555-5555-4555-8555-555555555555";
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("parseFileDetails", () => {
  it("trims, and an empty field is null", () => {
    expect(parseFileDetails(form({ note: "  ", document_date: "", expires_on: "" }), TODAY)).toEqual({ ok: true, value: { note: null, documentDate: null, expiresOn: null } });
    expect(parseFileDetails(form({ note: " a ", document_date: "2026-01-02", expires_on: "2027-01-02" }), TODAY)).toEqual({
      ok: true,
      value: { note: "a", documentDate: "2026-01-02", expiresOn: "2027-01-02" },
    });
  });
  it("names the field of a long note, an unreal day and a year slip", () => {
    const res = parseFileDetails(form({ note: "x".repeat(501), document_date: "2026-02-30", expires_on: "1026-01-01" }), TODAY);
    expect(res).toMatchObject({ ok: false, fieldErrors: { note: "note_too_long", document_date: "invalid_date" } });
    if (!res.ok) expect(res.fieldErrors.expires_on).toMatch(/^date_out_of_range:/);
  });
});

describe("parseLink", () => {
  it("no type is no link; a type needs a record", () => {
    expect(parseLink(form({ link_type: "", link_id: ID }))).toEqual({ ok: true, type: null, id: null });
    expect(parseLink(form({ link_type: "truck", link_id: ID.toUpperCase() }))).toEqual({ ok: true, type: "truck", id: ID });
    expect(parseLink(form({ link_type: "truck", link_id: "" }))).toEqual({ ok: false, fieldErrors: { link_id: "required" } });
    expect(parseLink(form({ link_type: "customer", link_id: ID }))).toEqual({ ok: false, fieldErrors: { link_type: "invalid_choice" } });
    expect(parseLink(form({ link_type: "truck", link_id: "x" }))).toEqual({ ok: false, fieldErrors: { link_id: "invalid_choice" } });
  });
});
