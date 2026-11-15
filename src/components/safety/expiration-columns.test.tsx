import { render, screen } from "@testing-library/react";
import type { ExpirationRow } from "@/types/database";
import { ExpirationState, expirationColumns } from "./expiration-columns";

const row = (patch: Partial<ExpirationRow>): ExpirationRow => ({
  id: "r",
  organization_id: "o",
  source: "item",
  item_id: "r",
  owner_type: "truck",
  owner_id: "t",
  owner_name: "1032",
  owner_number: "1032",
  kind: "insurance",
  title: null,
  expires_on: "2026-11-24",
  note: "Physical damage policy.",
  updated_at: "x",
  ...patch,
});

describe("expiration columns", () => {
  it("say the state in words, as a pill when it needs attention", () => {
    render(<ExpirationState expiresOn="2026-11-01" today="2026-11-15" />);
    expect(screen.getByText("Expired")).toBeTruthy();
  });

  it("export what the grid shows, in plain text", () => {
    const cols = expirationColumns({ today: "2026-11-15", tz: "America/Chicago" });
    expect(cols.map((c) => c.header)).toEqual(["Who", "Type", "Paper", "Expires", "State", "Note"]);
    const r = row({ kind: "other", title: "Port access permit", owner_type: "trailer", owner_name: "27735" });
    expect(cols.map((c) => c.csv!(r))).toEqual(["27735", "Trailer", "Port access permit", "2026-11-24", "Expires in 9 days", "Physical damage policy."]);
  });
});
