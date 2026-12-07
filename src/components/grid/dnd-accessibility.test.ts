import { dndAccessibility, dndAnnouncements } from "./dnd-accessibility";

// The announcement functions read only the ids; the rest of dnd-kit's Active and Over shapes does not matter here.
const item = (id: string) => ({ id }) as never;
const labels: Record<string, string> = { t1: "1040", t2: "1032" };
const a = dndAnnouncements((id) => labels[String(id)] ?? "");

describe("dndAnnouncements", () => {
  it("names the items by their labels, never by their ids", () => {
    expect(a.onDragStart({ active: item("t1") })).toBe("Picked up 1040.");
    expect(a.onDragOver({ active: item("t1"), over: item("t2") })).toBe("1040 is over 1032.");
    expect(a.onDragEnd({ active: item("t1"), over: item("t2") })).toBe("1040 was dropped over 1032.");
  });

  it("says when the item is over its own place or over nothing", () => {
    expect(a.onDragOver({ active: item("t1"), over: item("t1") })).toBe("1040 is in its own place.");
    expect(a.onDragOver({ active: item("t1"), over: null })).toBe("1040 is not over the list.");
    expect(a.onDragEnd({ active: item("t1"), over: null })).toBe("1040 was dropped.");
  });

  it("says a cancelled move puts the item back", () => {
    expect(a.onDragCancel({ active: item("t1"), over: item("t2") })).toBe("Moving was cancelled. 1040 is back in its place.");
  });

  it("falls back to the id when an item has no label", () => {
    expect(a.onDragStart({ active: item("zz") })).toBe("Picked up zz.");
  });
});

describe("dndAccessibility", () => {
  it("takes the screen-reader text to the body and adds announcements only with a label function", () => {
    expect(dndAccessibility()).toEqual({ container: document.body });
    const withLabels = dndAccessibility((id) => labels[String(id)] ?? "");
    expect(withLabels?.container).toBe(document.body);
    expect(withLabels?.announcements?.onDragStart({ active: item("t2") })).toBe("Picked up 1032.");
  });
});
