import { render, screen } from "@testing-library/react";
import type { RunListRow } from "@/lib/imports/queries";

vi.mock("./undo-button", () => ({ UndoButton: () => <button type="button">Undo</button> }));
vi.mock("@/lib/imports/queries", () => ({}));

import { ImportHistory, undoneByText, undoneText } from "./import-history";

const NOW = "2026-11-17T18:00:00Z";
const base: RunListRow = {
  id: "33333333-3333-4333-8333-333333333333",
  section: "trailers",
  status: "undone",
  file_name: "trailers.csv",
  file_removed_at: null,
  row_count: 3,
  created_by_name: "Dana Whitfield",
  applied_at: "2026-11-17T15:00:00Z",
  result_counts: { created: 1, filled: 1, updated: 0, skipped: 1, failed: 0 },
  undone_at: "2026-11-17T16:30:00Z",
  undo_result: { restored: 1, archived: 1, changed_since: ["T-502"], failed: [], in_use: ["T-900"], by_name: "Ana Ruiz" },
  created_at: "2026-11-17T14:59:00Z",
};

describe("History: undone runs", () => {
  it("FL-12 and FL-16: who undid it and when, and the word Undone once", () => {
    render(<ImportHistory rows={[base]} total={1} page={1} pageSize={50} tz="America/Chicago" now={NOW} />);
    const row = screen.getByRole("row", { name: /trailers\.csv/ });
    expect(row.querySelector("[data-undone-by]")!.textContent).toMatch(/^Undone by Ana Ruiz · /);
    expect(row.textContent).not.toMatch(/Undone\s*Undone/);
    expect(row.querySelector("[data-undo-result]")!.textContent).toBe("1 archived, 1 put back. Left as they are: T-502 (changed since); T-900 (in use now).");
    // An older run's stored counts still read.
    expect(row.textContent).toContain("1 created · 1 filled · 1 skipped");
  });

  it("an undo from before names were kept, or still in progress, reads without them", () => {
    expect(undoneByText({ undone_at: null, undo_result: null }, "America/Chicago", new Date(NOW))).toBe("Undone");
    expect(undoneByText({ undone_at: base.undone_at, undo_result: { restored: 0, archived: 1, changed_since: [], failed: [] } }, "America/Chicago", new Date(NOW))).toMatch(/^Undone · /);
    expect(undoneText({ restored: 0, archived: 2, changed_since: [], failed: ["T-9"] })).toBe("2 archived. Could not undo: T-9.");
    expect(undoneText(null)).toBe("");
  });
});

describe("History: runs still applying (0031)", () => {
  const applying = (startedMinutesAgo: number): RunListRow => ({
    ...base,
    status: "applying",
    applied_at: null,
    apply_started_at: new Date(Date.parse(NOW) - startedMinutesAgo * 60_000).toISOString(),
    result_counts: {},
    undone_at: null,
    undo_result: null,
  });

  it("a run being written says so and offers no Undo", () => {
    render(<ImportHistory rows={[applying(2)]} total={1} page={1} pageSize={50} tz="America/Chicago" now={NOW} />);
    const row = screen.getByRole("row", { name: /trailers\.csv/ });
    expect(row.querySelector("[data-applying]")!.textContent).toBe("Still writing. Refresh in a minute.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a run stalled for 10 minutes (the server stopped mid-apply) offers Undo", () => {
    render(<ImportHistory rows={[applying(15)]} total={1} page={1} pageSize={50} tz="America/Chicago" now={NOW} />);
    expect(screen.getByRole("row", { name: /trailers\.csv/ }).querySelector("[data-applying]")!.textContent).toBe("Stopped before it finished. Undo removes what it wrote.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });
});
