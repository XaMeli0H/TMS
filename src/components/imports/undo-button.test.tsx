import { act, fireEvent, render, screen } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/actions/imports", () => ({ undoImport: vi.fn() }));

// jsdom has no modal dialogs: the sheet is a Dialog, so open and close set the attribute only.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

import { undoImport } from "@/lib/actions/imports";
import { PHONE_QUERY } from "@/components/ui/phone-sheet";
import { UndoButton } from "./undo-button";

describe("UndoButton", () => {
  it("FL-9: a run undone in another tab says so and refreshes the list", async () => {
    vi.mocked(undoImport).mockResolvedValue({ error: "import_already_undone", alreadyUndone: true });
    render(<UndoButton section="trailers" runId="33333333-3333-4333-8333-333333333333" fileName="trailers.csv" />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo upload" }));
    });
    expect(screen.getByText("This upload was already undone.")).toBeInTheDocument();
    expect(screen.queryByText(/no longer open/)).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it("asks in a bottom sheet on a phone (narrower than 768px), in the row on a desktop", () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === PHONE_QUERY, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      render(<UndoButton section="trailers" runId="33333333-3333-4333-8333-333333333333" fileName="trailers.csv" />);
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      const sheet = screen.getByRole("dialog", { name: "Undo this upload?" });
      expect(sheet).toHaveTextContent("trailers.csv");
      expect(screen.getByRole("button", { name: "Undo upload" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Keep" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });
});
