import type { TrailerListRow } from "@/types/database";
import { trailerColumns } from "./trailer-columns";

const c = { today: "2026-11-30", tz: "America/Chicago" };

describe("trailerColumns: Home yard (0041)", () => {
  it("has no Home yard column unless asked for (members without Places view)", () => {
    expect(trailerColumns(c).map((col) => col.key)).not.toContain("home_yard");
    expect(trailerColumns(c, { homeYard: false }).map((col) => col.key)).not.toContain("home_yard");
  });

  it("with Places view: Home yard after Ownership, the yard's name in the cell and the CSV", () => {
    const cols = trailerColumns(c, { homeYard: true });
    const keys = cols.map((col) => col.key);
    expect(keys[keys.indexOf("ownership") + 1]).toBe("home_yard");
    const col = cols.find((x) => x.key === "home_yard")!;
    expect(col.header).toBe("Home yard");
    const yard = { home_place: { name: "Yard FL", zone_kind: "yard", archived_at: null } } as TrailerListRow;
    const none = { home_place: null } as TrailerListRow;
    expect(col.cell(yard)).toBe("Yard FL");
    expect(col.csv!(yard)).toBe("Yard FL");
    expect(col.cell(none)).toBe("");
    expect(col.csv!(none)).toBe("");
  });

  it("marks a yard archived since, or no longer a yard, with the form's words in the cell and the CSV", () => {
    const col = trailerColumns(c, { homeYard: true }).find((x) => x.key === "home_yard")!;
    const row = (home_place: TrailerListRow["home_place"]) => ({ home_place }) as TrailerListRow;
    for (const [place, text] of [
      [{ name: "Old Yard", zone_kind: "yard", archived_at: "2026-11-01T00:00:00Z" }, "Old Yard (archived)"],
      [{ name: "Joliet Shop", zone_kind: "shop", archived_at: null }, "Joliet Shop (not a yard)"],
      [{ name: "Plain place", zone_kind: null, archived_at: null }, "Plain place (not a yard)"],
      // Archived says more than the kind, as in the form.
      [{ name: "Old Shop", zone_kind: "shop", archived_at: "2026-11-01T00:00:00Z" }, "Old Shop (archived)"],
    ] as const) {
      expect(col.cell(row(place)), text).toBe(text);
      expect(col.csv!(row(place)), text).toBe(text);
    }
  });
});
