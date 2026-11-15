// Stream P, fix round 1, ruling 1: after a create the list is on the tab that holds the new
// record (the Archived tab never does). That needs the list's tabs, so every masterdata save
// action passes its list's place to savedRecordHref; the walk below fails when one does not.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";

const redirect = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (...a: unknown[]) => redirect(...a) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => ({ userId: "u1", organization: { id: "11111111-1111-4111-8111-111111111111" } }) }));
vi.mock("@/lib/masterdata/member-options", () => ({ listMemberOptions: async () => [] }));
vi.mock("@/lib/masterdata/mutate", () => ({
  insertRecord: vi.fn(async () => ({ ok: true, id: "55555555-5555-4555-8555-555555555555" })),
  updateRecord: vi.fn(),
  setArchived: vi.fn(),
  archiveError: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => ({}) }) }));

import { saveTeam } from "./teams";

const ACTIONS = "src/lib/actions";

/** Every savedRecordHref(...) call in the action files: the file and whether a 4th argument carries `spec`. */
function calls(): { file: string; withSpec: boolean }[] {
  const out: { file: string; withSpec: boolean }[] = [];
  for (const name of readdirSync(ACTIONS)) {
    if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
    const file = `${ACTIONS}/${name}`;
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && n.expression.getText(sf) === "savedRecordHref") {
        const place = n.arguments[3];
        const withSpec = place !== undefined && ts.isObjectLiteralExpression(place) && place.properties.some((p) => p.name?.getText(sf) === "spec");
        out.push({ file, withSpec });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

describe("masterdata save actions and the list's tabs", () => {
  it("every action's savedRecordHref call passes its list's tabs", () => {
    const found = calls();
    // Non-vacuity: drivers, teams, trucks, trailers, customers, places.
    expect(new Set(found.map((c) => c.file)).size).toBeGreaterThanOrEqual(6);
    expect(found.filter((c) => !c.withSpec).map((c) => c.file)).toEqual([]);
  });

  it("a team created from the Archived tab lands on the list's default tab, with the new team open", async () => {
    const form = new FormData();
    form.set("room_id", "11111111-1111-4111-8111-111111111111");
    form.set("name", "Team North");
    form.set("returnTo", "/drivers/teams?tab=archived&page=2&new=1");
    await saveTeam({}, form);
    expect(redirect).toHaveBeenCalledWith("/drivers/teams?id=55555555-5555-4555-8555-555555555555");
  });
});
