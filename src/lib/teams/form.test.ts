import { parseTeamForm } from "./form";
import { TEAM_LIST } from "./list";

describe("parseTeamForm", () => {
  it("trims the name; no manager is null", () => {
    expect(parseTeamForm({ name: "  Team North " })).toEqual({ ok: true, value: { name: "Team North", manager_member_id: null } });
  });

  it("requires a name and refuses a malformed manager id", () => {
    expect(parseTeamForm({ name: " ", manager_member_id: "boss" })).toMatchObject({ ok: false, fieldErrors: { name: "required", manager_member_id: "invalid" } });
  });

  it("keeps a manager id, lower-cased", () => {
    expect(parseTeamForm({ name: "South", manager_member_id: "6F1C2B9E-6A0B-4C55-9F2D-0C3B1E7A8D10" })).toEqual({
      ok: true,
      value: { name: "South", manager_member_id: "6f1c2b9e-6a0b-4c55-9f2d-0c3b1e7a8d10" },
    });
  });
});

describe("TEAM_LIST", () => {
  it("has all and archived", () => {
    expect(Object.keys(TEAM_LIST.tabs)).toEqual(["all", "archived"]);
  });

  it("reads the team_list view", () => {
    expect(TEAM_LIST.source).toBe("team_list");
    expect(TEAM_LIST.search).toEqual(["name"]);
  });
});
