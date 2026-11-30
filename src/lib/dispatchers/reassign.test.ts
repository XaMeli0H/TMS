import { changesProblem } from "@/lib/audit/shape";
import { reassignChange, reassignResultText, parseReassignResult } from "./reassign";

describe("reassignResultText", () => {
  it.each([
    [{ drivers_moved: 3, loads_moved: 7, loads_kept: 2 }, "Moved 3 drivers and 7 loads. 2 loads kept their dispatcher."],
    [{ drivers_moved: 1, loads_moved: 1, loads_kept: 1 }, "Moved 1 driver and 1 load. 1 load kept its dispatcher."],
    [{ drivers_moved: 2, loads_moved: 0, loads_kept: 0 }, "Moved 2 drivers."],
    [{ drivers_moved: 0, loads_moved: 4, loads_kept: 0 }, "Moved 4 loads."],
    [{ drivers_moved: 0, loads_moved: 0, loads_kept: 3 }, "Nothing to move. 3 loads kept their dispatcher."],
    [{ drivers_moved: 0, loads_moved: 0, loads_kept: 0 }, "Nothing to move"],
  ])("%o → %s", (r, text) => {
    expect(reassignResultText(r)).toBe(text);
  });
});

describe("parseReassignResult", () => {
  it("reads the function's jsonb into rows and counts", () => {
    const r = parseReassignResult({ drivers: [{ id: "d1", from: null }], loads: [{ id: "l1", from: "m1" }, { id: "l2", from: null }], loads_kept: 1 });
    expect(r).toEqual({ drivers: [{ id: "d1", from: null }], loads: [{ id: "l1", from: "m1" }, { id: "l2", from: null }], counts: { drivers_moved: 1, loads_moved: 2, loads_kept: 1 } });
  });

  it("treats missing parts as empty", () => {
    expect(parseReassignResult({ loads: [], loads_kept: 0 })).toEqual({ drivers: [], loads: [], counts: { drivers_moved: 0, loads_moved: 0, loads_kept: 0 } });
    expect(parseReassignResult(null)).toEqual({ drivers: [], loads: [], counts: { drivers_moved: 0, loads_moved: 0, loads_kept: 0 } });
  });
});

describe("reassignChange", () => {
  it("is the {changes:{field:{from,to}}} shape the audit log checks", () => {
    const p = reassignChange("dispatcher_member_id", null, "m1");
    expect(p).toEqual({ changes: { dispatcher_member_id: { from: null, to: "m1" } } });
    expect(changesProblem(p)).toBeNull();
  });
});
