import { formValues, movedTarget, parseForm, savedRecordHref } from "./form";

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
  it("decimal: a comma only as a thousands separator in groups of three; anything else is invalid (polish A, item 7)", () => {
    const d = { x: { kind: "decimal", min: -1e9, max: 1e9, scale: 2 } } as const;
    const read = (x: string) => parseForm({ x }, d);
    for (const [input, value] of [
      ["1,250", 1250],
      ["12,500.5", 12500.5],
      ["1250", 1250],
      ["1,250.00", 1250],
      ["1,234,567.8", 1234567.8],
      ["-1,250", -1250],
      ["-5", -5],
      [".5", 0.5],
      ["5.", 5],
    ] as const)
      expect(read(input), input).toEqual({ ok: true, value: { x: value } });
    for (const input of ["4,12", "1,2,3", ",5", "1,25", "1 250", "12,50.5", "1250,000", "1,250,", "1,,250", "1,2500"]) expect(read(input), input).toEqual({ ok: false, fieldErrors: { x: "invalid" } });
    expect(read("")).toEqual({ ok: true, value: { x: null } });
  });

  it("grouped thousands start with 1–9: a leading-zero group is invalid (fix round 1, ruling 2)", () => {
    const d = { x: { kind: "decimal", min: -1e9, max: 1e9, scale: 2 } } as const;
    for (const input of ["0,500", "01,250", "-0,500", "00,125.5"]) expect(parseForm({ x: input }, d), input).toEqual({ ok: false, fieldErrors: { x: "invalid" } });
    for (const [input, value] of [["1,000,000", 1000000], ["0.5", 0.5], ["0", 0], ["0500", 500], ["412,345.67", 412345.67]] as const) expect(parseForm({ x: input }, d), input).toEqual({ ok: true, value: { x: value } });
  });

  it("int: grouped thousands under the same rule; a misplaced comma is invalid (fix round 1, ruling 3)", () => {
    const n = { x: { kind: "int", min: -1e9, max: 1e9 } } as const;
    for (const [input, value] of [["42,000", 42000], ["1,250", 1250], ["1,000,000", 1000000], ["-1,250", -1250], ["1250", 1250], ["-5", -5], ["0", 0]] as const)
      expect(parseForm({ x: input }, n), input).toEqual({ ok: true, value: { x: value } });
    for (const input of ["4,12", "1,2,3", "0,500", "01,250", ",5", "1,25", "1 250", "1,250.00", "2.5", "42,000,"]) expect(parseForm({ x: input }, n), input).toEqual({ ok: false, fieldErrors: { x: "invalid" } });
  });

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

// m8: after a save the list is on a tab that holds the saved record (every list with status tabs).
describe("savedRecordHref with the list's tabs", () => {
  const tabs = {
    active: { label: "Active", archived: false, eq: { status: "active" } },
    prehire: { label: "Pre-hire", archived: false, eq: { status: "prehire" } },
    inactive: { label: "Inactive", archived: false, eq: { status: "inactive" } },
    all: { label: "All", archived: false },
    archived: { label: "Archived", archived: true },
  };
  const list = (row: Record<string, unknown>) => ({ spec: { tabs, defaultTab: "active" }, row, created: false });

  it("a new driver in Pre-hire, saved from the default tab: the list opens on Pre-hire", () => {
    expect(savedRecordHref("/drivers?new=1", "/drivers", "abc", { ...list({ status: "prehire" }), created: true })).toBe("/drivers?tab=prehire&id=abc");
  });

  // Fix round 1, ruling 3: a create lands where the new record is in view; an edit keeps the person's selection.
  it("a create drops the search, every filter and the page, keeping the sort", () => {
    expect(savedRecordHref("/drivers?sort=-number&f.team=t1&f.driver_type=company&q=zzz&page=2&new=1", "/drivers", "abc", { ...list({ status: "prehire" }), created: true })).toBe(
      "/drivers?sort=-number&tab=prehire&id=abc",
    );
    expect(savedRecordHref("/drivers?tab=all&q=zzz&new=1", "/drivers", "abc", { ...list({ status: "prehire" }), created: true })).toBe("/drivers?tab=all&id=abc");
  });

  // Group 2, point 17 (A1): an edit never moves the list; a record that left the tab is named in a note.
  it("an edit keeps the search, filters and tab; a record that left the tab gets the moved note", () => {
    expect(savedRecordHref("/drivers?f.team=t1&q=lee&edit=1&id=abc", "/drivers", "abc", { ...list({ status: "inactive" }), created: false })).toBe("/drivers?f.team=t1&q=lee&moved=abc&to=inactive");
  });

  it("an edit that moves the record to another tab stays on the tab and the page", () => {
    expect(savedRecordHref("/drivers?tab=prehire&page=3&q=lee&edit=1&id=abc", "/drivers", "abc", list({ status: "active" }))).toBe("/drivers?tab=prehire&page=3&q=lee&moved=abc&to=active");
    expect(savedRecordHref("/drivers?tab=active&edit=1&id=abc", "/drivers", "abc", list({ status: "inactive" }))).toBe("/drivers?tab=active&moved=abc&to=inactive");
  });

  it("an edit the tab still holds keeps the record open and clears an old note", () => {
    expect(savedRecordHref("/drivers?tab=active&page=3&moved=x1&to=inactive&edit=1&id=abc", "/drivers", "abc", list({ status: "active" }))).toBe("/drivers?tab=active&page=3&id=abc");
    expect(savedRecordHref("/drivers?tab=active&edit=1&id=abc", "/drivers", "abc", list({ notes: "late" }))).toBe("/drivers?tab=active&id=abc");
  });

  it("trucks: an edit to Inactive from Active names the record; a create still follows it (m8)", () => {
    const trucks = {
      tabs: { active: { label: "Active", archived: false, eq: { status: "active" } }, inactive: { label: "Inactive", archived: false, eq: { status: "inactive" } }, archived: { label: "Archived", archived: true } },
      defaultTab: "active",
    };
    const at = (row: Record<string, unknown>, created: boolean) => ({ spec: trucks, row, created });
    expect(savedRecordHref("/trucks?tab=active&page=3&edit=t1&id=t1", "/trucks", "t1", at({ status: "inactive" }, false))).toBe("/trucks?tab=active&page=3&moved=t1&to=inactive");
    expect(savedRecordHref("/trucks?tab=active&new=1", "/trucks", "t1", at({ status: "inactive" }, true))).toBe("/trucks?tab=inactive&id=t1");
  });

  it("stays on a tab that still holds the record (All, or its own status)", () => {
    expect(savedRecordHref("/drivers?tab=all&page=2&new=1", "/drivers", "abc", list({ status: "prehire" }))).toBe("/drivers?tab=all&page=2&id=abc");
    expect(savedRecordHref("/drivers?new=1", "/drivers", "abc", list({ status: "active" }))).toBe("/drivers?id=abc");
  });

  it("worklist tabs of places: an IS NULL and a boolean rule", () => {
    const places = {
      tabs: {
        all: { label: "All", archived: false },
        missing_coordinates: { label: "Missing coordinates", archived: false, isNull: ["lat"] },
        banned: { label: "Banned", archived: false, eq: { is_banned: true } },
        archived: { label: "Archived", archived: true },
      },
      defaultTab: "all",
    };
    expect(savedRecordHref("/places?tab=missing_coordinates&edit=1&id=p1", "/places", "p1", { spec: places, row: { lat: 41.5, is_banned: false }, created: false })).toBe("/places?tab=missing_coordinates&moved=p1&to=all");
    expect(savedRecordHref("/places?tab=banned&edit=1&id=p1", "/places", "p1", { spec: places, row: { lat: null, is_banned: true }, created: false })).toBe("/places?tab=banned&id=p1");
  });

  it("leaves the Archived tab and a tab it cannot judge alone", () => {
    expect(savedRecordHref("/drivers?tab=archived&edit=1&id=abc", "/drivers", "abc", list({ status: "prehire" }))).toBe("/drivers?tab=archived&id=abc");
    expect(savedRecordHref("/drivers?tab=active&new=1", "/drivers", "abc", list({}))).toBe("/drivers?tab=active&id=abc");
  });

  // Stream P, P-1: the Archived tab never holds a new record.
  describe("a create from the Archived tab", () => {
    const created = (row: Record<string, unknown>) => ({ ...list(row), created: true });

    it("moves to the status tab that holds the new record", () => {
      expect(savedRecordHref("/drivers?tab=archived&page=2&new=1", "/drivers", "abc", created({ status: "prehire" }))).toBe("/drivers?tab=prehire&id=abc");
    });

    it("moves to the default tab when that tab holds the new record", () => {
      expect(savedRecordHref("/drivers?tab=archived&new=1", "/drivers", "abc", created({ status: "active" }))).toBe("/drivers?id=abc");
    });

    it("moves to the default tab when the list has no status tab for the record", () => {
      const trucks = { tabs: { all: { label: "All", archived: false }, archived: { label: "Archived", archived: true } }, defaultTab: "all" };
      expect(savedRecordHref("/trucks?tab=archived&new=1", "/trucks", "t1", { spec: trucks, row: { number: "101" }, created: true })).toBe("/trucks?id=t1");
      expect(savedRecordHref("/drivers?tab=archived&new=1", "/drivers", "abc", created({ status: "nonexistent" }))).toBe("/drivers?id=abc");
    });

    it("a create from a status tab or the default tab is unchanged", () => {
      expect(savedRecordHref("/drivers?tab=inactive&new=1", "/drivers", "abc", created({ status: "prehire" }))).toBe("/drivers?tab=prehire&id=abc");
      expect(savedRecordHref("/drivers?new=1", "/drivers", "abc", created({ status: "active" }))).toBe("/drivers?id=abc");
    });

    it("an edit of an archived record from the Archived tab stays there", () => {
      expect(savedRecordHref("/drivers?tab=archived&page=2&edit=1&id=abc", "/drivers", "abc", list({ status: "active" }))).toBe("/drivers?tab=archived&page=2&id=abc");
    });
  });
});

describe("movedTarget", () => {
  const spec = { tabs: { active: { label: "Active", archived: false }, inactive: { label: "Inactive", archived: false } }, defaultTab: "active" };
  const ID = "0b9e5f8e-2a4c-4f3e-9d5e-1c2b3a4d5e6f";

  it("reads a uuid and a known tab", () => {
    expect(movedTarget(spec, { moved: ID, to: "inactive" })).toEqual({ id: ID, to: "inactive" });
  });

  it("refuses an unknown tab, a non-uuid and a missing value", () => {
    expect(movedTarget(spec, { moved: ID, to: "bogus" })).toBeNull();
    expect(movedTarget(spec, { moved: "abc", to: "inactive" })).toBeNull();
    expect(movedTarget(spec, { moved: ID })).toBeNull();
    expect(movedTarget(spec, { moved: ID, to: "toString" })).toBeNull();
  });
});
