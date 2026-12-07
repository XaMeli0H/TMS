import { gridSchemaFor, planList } from "@/lib/masterdata/list";
import { parseGridState } from "@/lib/grid/url-state";
import { FLEET_BOARD_LIST, showsOrderControls } from "./board";
import { isTagColor, parseTagName, TAG_COLORS, TAG_DOT_CLASS, tagFilterDef, tagsText } from "./tags";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const GONE = "33333333-3333-4333-8333-333333333333";

describe("parseTagName", () => {
  it("trims and rejects empty, long and non-string names", () => {
    expect(parseTagName("  Team ")).toBe("Team");
    expect(parseTagName("x".repeat(24))).toBe("x".repeat(24));
    expect(parseTagName("")).toBeNull();
    expect(parseTagName("   ")).toBeNull();
    expect(parseTagName("x".repeat(25))).toBeNull();
    expect(parseTagName(5)).toBeNull();
  });
});

describe("isTagColor and the palette", () => {
  it("accepts palette keys only", () => {
    expect(isTagColor("red")).toBe(true);
    expect(isTagColor("#f00")).toBe(false);
    expect(isTagColor(null)).toBe(false);
  });
  it("has a token class for every colour", () => {
    for (const c of TAG_COLORS) expect(TAG_DOT_CLASS[c]).toMatch(/^bg-d-[a-z]+$/);
    expect(TAG_DOT_CLASS.green).toBe("bg-d-ok");
    expect(TAG_DOT_CLASS.gray).toBe("bg-d-idle");
  });
});

describe("tagsText", () => {
  it("joins the names for the CSV", () => {
    expect(tagsText([])).toBe("");
    expect(tagsText([{ name: "Team" }, { name: "Reefer" }])).toBe("Team, Reefer");
  });
});

describe("the tag filter on the board", () => {
  const defs = [tagFilterDef([{ id: A, name: "Team" }, { id: B, name: "Reefer" }])];
  const state = (q: Record<string, string>) => parseGridState(q, gridSchemaFor(FLEET_BOARD_LIST, defs));
  it("is an enum filter of the live tags", () => {
    expect(defs[0]).toEqual({ key: "tag", label: "Tag", type: "enum", options: [{ value: A, label: "Team" }, { value: B, label: "Reefer" }] });
  });
  it("plans an overlaps filter, not an in", () => {
    const p = planList(FLEET_BOARD_LIST, state({ "f.tag": `${A},${B}` }));
    expect(p.overlaps).toEqual([["tag_ids", [A, B]]]);
    expect(p.in.some(([c]) => c === "tag_ids")).toBe(false);
  });
  it("plans no overlaps without the filter", () => {
    expect(planList(FLEET_BOARD_LIST, state({})).overlaps).toEqual([]);
  });
  it("drops an unknown or archived id", () => {
    const s = state({ "f.tag": `${A},${GONE}` });
    expect(s.filters.enums.tag).toEqual([A]);
    expect(planList(FLEET_BOARD_LIST, state({ "f.tag": GONE })).overlaps).toEqual([]);
  });
  it("hides the order controls under a tag filter", () => {
    expect(showsOrderControls(state({}))).toBe(true);
    expect(showsOrderControls(state({ "f.tag": A }))).toBe(false);
  });
});
