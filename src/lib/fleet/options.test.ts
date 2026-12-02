import { errorMessage } from "@/lib/errors/messages";
import { fieldErrorFromPg } from "@/lib/masterdata/pg-errors";
import { EQUIPMENT_TYPES } from "@/lib/trailers/model";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { choiceOf, FLEET_OPTIONS_TABLE, parseFleetChoice, parseFleetOptionLabel, pickerEntries, splitFleetChoice } from "./options";

const ID = "0b3d3c1e-6e2a-4f4b-9c1d-2a1b3c4d5e6f";
const OLD = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("fleet list choices (0032)", () => {
  it("a picker's value is a preset or option:<uuid>; 'custom' and anything else are refused", () => {
    const presets = OWNERSHIP_OPTIONS.map((o) => o.value);
    expect(parseFleetChoice("owned", presets)).toEqual({ value: "owned" });
    expect(parseFleetChoice(` option:${ID.toUpperCase()} `, presets)).toEqual({ value: `option:${ID}` });
    for (const bad of ["custom", "option:", "option:custom", "Owned", "rented"]) expect(parseFleetChoice(bad, presets), bad).toEqual({ error: "invalid" });
  });

  it("splits into the column pair and reads it back", () => {
    expect(splitFleetChoice("dry_van")).toEqual({ value: "dry_van", optionId: null });
    expect(splitFleetChoice(`option:${ID}`)).toEqual({ value: "custom", optionId: ID });
    expect(choiceOf("custom", ID)).toBe(`option:${ID}`);
    expect(choiceOf("reefer", null)).toBe("reefer");
    expect(choiceOf("custom", null)).toBe("");
  });

  it("step deck is a preset, before Other", () => {
    expect(EQUIPMENT_TYPES.map((t) => t.label)).toEqual(["Dry van", "Reefer", "Flatbed", "Step deck", "Other"]);
  });

  it("pickers: presets, then live names, then the unit's own archived name, marked", () => {
    const own = [
      { id: ID, label: "Conestoga", archived: false },
      { id: OLD, label: "Lowboy", archived: true },
    ];
    expect(pickerEntries(EQUIPMENT_TYPES, own, null).map((e) => e.label)).toEqual(["Dry van", "Reefer", "Flatbed", "Step deck", "Other", "Conestoga"]);
    expect(pickerEntries(EQUIPMENT_TYPES, own, { id: OLD, label: "Lowboy" }).at(-1)).toEqual({ value: `option:${OLD}`, label: "Lowboy (archived)" });
    expect(pickerEntries(EQUIPMENT_TYPES, own, { id: ID, label: "Conestoga" })).toHaveLength(6);
  });

  it("a name is trimmed, inner spaces collapsed, 1 to 40 characters, and not a built-in name", () => {
    expect(parseFleetOptionLabel("  Lease   to own ", "ownership")).toEqual({ value: "Lease to own" });
    expect(parseFleetOptionLabel("   ", "ownership")).toEqual({ error: "required" });
    expect(parseFleetOptionLabel("x".repeat(41), "trailer_type")).toEqual({ error: "too_long" });
    expect(parseFleetOptionLabel("x".repeat(40), "trailer_type")).toEqual({ value: "x".repeat(40) });
    expect(parseFleetOptionLabel("step DECK", "trailer_type")).toEqual({ error: "fleet_option_builtin" });
    expect(parseFleetOptionLabel("Owned", "ownership")).toEqual({ error: "fleet_option_builtin" });
    // A built-in name of the other list is fine.
    expect(parseFleetOptionLabel("Owned", "trailer_type")).toEqual({ value: "Owned" });
    expect(errorMessage("fleet_option_builtin")).toBe("This name is already built in.");
  });

  it("a duplicate live name is a field error under the name", () => {
    expect(fieldErrorFromPg({ code: "23505", message: 'duplicate key value violates unique constraint "fleet_options_label_active_key"' }, FLEET_OPTIONS_TABLE.constraints)).toEqual({
      field: "label",
      code: "duplicate",
    });
    expect(errorMessage("fleet_option_taken")).toBe("This list already has this name.");
  });

  it("the room's order puts its own name first, then the presets in code order", () => {
    const own = [{ id: ID, label: "Conestoga", archived: false }];
    const layout = [
      { entry: `option:${ID}`, position: 10, hidden: false },
      { entry: "dry_van", position: 20, hidden: false },
    ];
    expect(pickerEntries(EQUIPMENT_TYPES, own, null, layout).map((e) => e.label)).toEqual(["Conestoga", "Dry van", "Reefer", "Flatbed", "Step deck", "Other"]);
  });

  it("a hidden preset leaves the picker, but stays, marked, for the unit that has it", () => {
    const layout = [{ entry: "reefer", position: 10, hidden: true }];
    expect(pickerEntries(EQUIPMENT_TYPES, [], null, layout).map((e) => e.value)).not.toContain("reefer");
    expect(pickerEntries(EQUIPMENT_TYPES, [], null, layout, "reefer").find((e) => e.value === "reefer")).toEqual({ value: "reefer", label: "Reefer (hidden)" });
    expect(pickerEntries(EQUIPMENT_TYPES, [], null, layout, "dry_van").find((e) => e.value === "reefer")).toBeUndefined();
  });
});
