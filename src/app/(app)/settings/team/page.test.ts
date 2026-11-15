// Stream P, P-5: the team list shows one count, the grid's own "1–2 of 2", as the rooms list does
// (src/app/(app)/platform/rooms/page.test.ts); no second "N members" beside it.
import { readFileSync } from "node:fs";
import ts from "typescript";

function dataGridProps(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const props: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(sf) === "DataGrid") {
      for (const a of n.attributes.properties) if (ts.isJsxAttribute(a)) props.push(a.name.getText(sf));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return props;
}

describe("team list", () => {
  it("renders the grid (non-vacuity) without a footer count of its own", () => {
    const props = dataGridProps("src/app/(app)/settings/team/page.tsx");
    expect(props).toContain("total");
    expect(props).not.toContain("footer");
  });
});
