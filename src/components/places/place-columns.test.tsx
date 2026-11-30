import { render } from "@testing-library/react";
import type { Place } from "@/types/database";
import { placeColumns } from "./place-columns";

const col = placeColumns().find((c) => c.key === "zone")!;
const row = (zone_kind: string | null) => ({ zone_kind, tags: [] }) as unknown as Place;

describe("Zone column of /places", () => {
  it("shows a bad-tone pill for Restricted and a neutral one for Yard", () => {
    const bad = render(<>{col.cell(row("restricted")) as React.ReactNode}</>);
    expect(bad.getByText("Restricted").className).toContain("bg-pill-bg");
    const ok = render(<>{col.cell(row("yard")) as React.ReactNode}</>);
    expect(ok.getByText("Yard").className).toContain("bg-hover");
  });

  it("exports the label, or an empty cell without a kind", () => {
    expect(col.csv!(row("yard"))).toBe("Yard");
    expect(col.csv!(row(null))).toBe("");
    expect(col.cell(row(null))).toBe("");
  });
});
