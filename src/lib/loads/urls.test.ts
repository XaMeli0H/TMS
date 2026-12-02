import { afterActionHref, LOAD_DIALOG_PARAMS, loadHref, dialogParamsToDrop } from "./urls";

describe("load URLs", () => {
  it("contract values", () => {
    expect(afterActionHref("/loads?tab=active&id=X&status=1", "Y")).toBe("/loads?tab=active&id=Y");
    expect(afterActionHref("//evil.com", "Y")).toBe("/loads?id=Y");
    expect(afterActionHref("/live?id=X&cancel=1", "X")).toBe("/live?id=X");
    expect(loadHref("/loads", { tab: "active", id: "X", status: "1" }, { status: null })).toBe("/loads?tab=active&id=X");
  });

  it("every dialog key is removed after an action; other keys stay", () => {
    expect(LOAD_DIALOG_PARAMS).toEqual(["new", "copy", "edit", "status", "cancel", "assign", "assign_driver", "actual"]);
    expect(afterActionHref("/loads?new=1&copy=C&edit=Z&status=1&cancel=1&assign=1&assign_driver=D&sort=-pickup&f.status=booked", "Y")).toBe("/loads?sort=-pickup&f.status=booked&id=Y");
    expect(afterActionHref(undefined, "Y")).toBe("/loads?id=Y");
    expect(afterActionHref(42, "Y")).toBe("/loads?id=Y");
  });

  it("loadHref keeps repeated values and the open record when a dialog closes", () => {
    expect(loadHref("/loads", { id: "X", assign: "1", "f.status": ["booked", "assigned"] }, { assign: null })).toBe("/loads?id=X&f.status=booked&f.status=assigned");
    expect(loadHref("/loads", { id: "X" }, { status: "1" })).toBe("/loads?id=X&status=1");
  });
});

describe("dialogParamsToDrop (OPS-8)", () => {
  it("drops edit beside new=1; nothing otherwise", () => {
    expect(dialogParamsToDrop({ new: "1", edit: "x" })).toEqual({ edit: null });
    expect(dialogParamsToDrop({ new: "1", edit: ["x", "y"] })).toEqual({ edit: null });
    expect(dialogParamsToDrop({ new: "1", edit: "" })).toBeNull();
    expect(dialogParamsToDrop({ new: "1" })).toBeNull();
    expect(dialogParamsToDrop({ edit: "x" })).toBeNull();
    expect(dialogParamsToDrop({ new: "0", edit: "x" })).toBeNull();
  });
});
