import { fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
let search = new URLSearchParams("tab=active&id=42");
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/loads",
  useSearchParams: () => search,
}));

import { DetailPanel, MissingRecordPanel } from "./detail-panel";

beforeEach(() => {
  push.mockClear();
  search = new URLSearchParams("tab=active&id=42");
});

describe("DetailPanel", () => {
  it("moves focus to its heading when it opens", () => {
    render(<DetailPanel title="2611-0184" closeHref="/loads?tab=active">body</DetailPanel>);
    expect(screen.getByRole("heading", { name: "2611-0184" })).toHaveFocus();
  });

  it("closes on Esc by navigating to closeHref", () => {
    render(<DetailPanel title="T" closeHref="/loads?tab=active">body</DetailPanel>);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(push).toHaveBeenCalledWith("/loads?tab=active");
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/loads?tab=active");
  });

  it("ignores Esc when an open dialog or menu owns it", () => {
    render(
      <>
        <DetailPanel title="T" closeHref="/loads">body</DetailPanel>
        <dialog open>d</dialog>
      </>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(push).not.toHaveBeenCalled();
  });

  it("falls back to the current page without `id` for an off-site closeHref", () => {
    render(<DetailPanel title="T" closeHref="//evil.example/x">body</DetailPanel>);
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/loads?tab=active");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(push).toHaveBeenCalledWith("/loads?tab=active");
  });
});

// The live map's unit card: on a phone a bottom sheet, not a full-screen view (no Back, the top bar stays).
describe("DetailPanel as a phone sheet", () => {
  it("is not a full-screen record view and closes with its × only", () => {
    render(
      <DetailPanel title="T" closeHref="/live?layer=all" phone="sheet">
        body
      </DetailPanel>,
    );
    const panel = screen.getByRole("complementary", { name: "T" });
    expect(panel).not.toHaveAttribute("data-detail-view");
    expect(panel).toHaveAttribute("data-detail-sheet");
    expect(screen.queryByRole("link", { name: "Back" })).toBeNull();
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/live?layer=all");
    expect(screen.getByRole("link", { name: "Close" }).className).not.toContain("max-md:hidden");
  });

  it("the default stays the full-screen view with Back", () => {
    render(<DetailPanel title="T" closeHref="/loads">body</DetailPanel>);
    expect(screen.getByRole("complementary", { name: "T" })).toHaveAttribute("data-detail-view");
    expect(screen.getByRole("link", { name: "Back" })).toBeInTheDocument();
  });
});

describe("DetailPanel Esc from fields", () => {
  it("ignores Esc from an input, a contenteditable, and during IME composition", () => {
    render(
      <DetailPanel title="T" closeHref="/loads">
        <input aria-label="Note" />
        <div aria-label="Rich" contentEditable suppressContentEditableWarning />
      </DetailPanel>,
    );
    fireEvent.keyDown(screen.getByLabelText("Note"), { key: "Escape" });
    fireEvent.keyDown(screen.getByLabelText("Rich"), { key: "Escape" });
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(push).toHaveBeenCalledWith("/loads");
  });
});

describe("MissingRecordPanel", () => {
  it("says the record is not found, with only a close link (an unknown or another room's id, found by the e2e isolation check)", () => {
    render(<MissingRecordPanel closeHref="/settings/team" />);
    expect(screen.getByRole("complementary", { name: "Not found" })).toBeInTheDocument();
    expect(screen.getByText("This record no longer exists.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/settings/team");
  });
});
