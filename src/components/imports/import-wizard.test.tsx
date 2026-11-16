import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { RoomScope } from "@/components/shell/room-scope";
import type { PreviewView, RowView } from "@/lib/imports/view";

vi.mock("@/lib/actions/imports", () => ({ startImportUpload: vi.fn(), previewImport: vi.fn(), applyImport: vi.fn() }));
vi.mock("@/components/loads/upload-put", () => ({ putFile: vi.fn(async () => true) }));

import { applyImport, previewImport, startImportUpload } from "@/lib/actions/imports";
import { ImportWizard } from "./import-wizard";

const ROOM = "99999999-9999-4999-8999-999999999999";
const RUN = "33333333-3333-4333-8333-333333333333";

const row = (n: number, label: RowView["label"], over: Partial<RowView> = {}): RowView => ({
  row: n,
  label,
  record: `T-${n}`,
  text: label,
  changed: [],
  kept: [],
  conflict: null,
  unknownId: null,
  note: null,
  errors: [],
  ...over,
});

const LONG = "X".repeat(300);
const VIEW: PreviewView = {
  runId: RUN,
  fileName: "trailers.csv",
  section: "trailers",
  by: "headers",
  ignored: [],
  counts: { new: 2, fill: 0, update: 0, same: 1, conflict: 1, error: 0 },
  untouched: 0,
  rows: [row(2, "new", { record: LONG }), row(3, "new"), row(4, "same"), row(5, "conflict", { conflict: "Another row of this file has the same unit number (row 2)." })],
  errors: [],
  errorCount: 0,
};

async function toPreview() {
  vi.mocked(startImportUpload).mockResolvedValue({ ticket: { runId: RUN, signedUrl: "http://storage.test/up", contentType: "text/csv" } });
  vi.mocked(previewImport).mockResolvedValue({ preview: VIEW });
  render(
    <RoomScope roomId={ROOM}>
      <main>
        <h1>Import</h1>
        <ImportWizard sections={[{ key: "trailers", label: "Trailers" }]} />
      </main>
    </RoomScope>,
  );
  fireEvent.change(document.getElementById("import-file")!, { target: { files: [new File(["Unit\nT-2\n"], "trailers.csv", { type: "text/csv" })] } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Upload and check" }));
  });
  return screen.getByRole("form", { name: "Preview" });
}

beforeEach(() => vi.clearAllMocks());

describe("Import wizard: preview", () => {
  it("FL-6: Apply is off with a hint while no row is ticked; Select none and Select all", async () => {
    const preview = await toPreview();
    const apply = within(preview).getByRole("button", { name: "Apply chosen rows" });
    expect(apply).toBeEnabled();
    fireEvent.click(within(preview).getByRole("button", { name: "Select none" }));
    expect(within(preview).getByRole("checkbox", { name: "Write row 2" })).not.toBeChecked();
    expect(apply).toBeDisabled();
    expect(within(preview).getByText("Choose at least one row.")).toBeInTheDocument();
    fireEvent.click(within(preview).getByRole("button", { name: "Select all" }));
    // Every row that may be chosen, Already there too; never a conflict.
    expect(within(preview).getByRole("checkbox", { name: "Write row 4" })).toBeChecked();
    expect(within(preview).getByRole("checkbox", { name: "Write row 5" })).not.toBeChecked();
    expect(apply).toBeEnabled();
    // Only Already there ticked: nothing to write.
    fireEvent.click(within(preview).getByRole("checkbox", { name: "Write row 2" }));
    fireEvent.click(within(preview).getByRole("checkbox", { name: "Write row 3" }));
    expect(apply).toBeDisabled();
  });

  it("filters rows by label on the client; a hidden row's tick still counts", async () => {
    const preview = await toPreview();
    fireEvent.change(within(preview).getByRole("combobox", { name: "Show rows" }), { target: { value: "conflict" } });
    expect(preview.querySelector('tr[data-row="5"]')).toBeVisible();
    expect(preview.querySelector('tr[data-row="2"]')).not.toBeVisible();
    vi.mocked(applyImport).mockResolvedValue({ result: { counts: { created: 2, filled: 0, updated: 0, same: 1, not_chosen: 0, conflict: 1, error: 0, failed: 0, skipped: 0 }, rows: [], section: "trailers" } });
    await act(async () => {
      fireEvent.click(within(preview).getByRole("button", { name: "Apply chosen rows" }));
    });
    const posted = vi.mocked(applyImport).mock.calls[0][1] as FormData;
    expect(JSON.parse(posted.get("rows") as string)).toEqual([2, 3]);
    expect(screen.getByText("2 created · 1 already there · 1 conflict")).toBeInTheDocument();
  });

  it("FL-8: a long record is cut with an ellipsis and its full text in the title", async () => {
    const preview = await toPreview();
    const cell = within(preview).getByTitle(LONG);
    expect(cell.className).toMatch(/\btruncate\b/);
    expect(within(preview).getByRole("table", { name: "Rows" }).className).toMatch(/\btable-fixed\b/);
  });

  it("FL-15: Cancel puts focus on the upload step's heading", async () => {
    const preview = await toPreview();
    const cancel = within(preview).getByRole("button", { name: "Cancel" });
    cancel.focus();
    await act(async () => {
      fireEvent.click(cancel);
    });
    expect(screen.queryByRole("form", { name: "Preview" })).toBeNull();
    expect(screen.getByRole("heading", { name: "2. Upload a file" })).toHaveFocus();
  });

  it("FL-7: a 0-byte file is empty, not missing", async () => {
    render(
      <RoomScope roomId={ROOM}>
        <ImportWizard sections={[{ key: "trailers", label: "Trailers" }]} />
      </RoomScope>,
    );
    fireEvent.change(document.getElementById("import-file")!, { target: { files: [new File([], "empty.csv", { type: "text/csv" })] } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Upload and check" }));
    });
    expect(screen.getByText("The file is empty.")).toBeInTheDocument();
    expect(startImportUpload).not.toHaveBeenCalled();
  });
});
