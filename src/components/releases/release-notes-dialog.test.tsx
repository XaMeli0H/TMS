import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { Release } from "@/lib/releases/notes";

vi.mock("@/lib/actions/shell", () => ({ markReleasesRead: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { markReleasesRead } from "@/lib/actions/shell";
import { ReleaseNotesDialog } from "./release-notes-dialog";
import { resetForTests } from "./visibility";

const RELEASES: Release[] = [
  { id: "2026-12-01.1", date: "2026-12-01", title: "Faster loads list", items: ["The loads list opens faster."] },
  { id: "2026-11-17.1", date: "2026-11-17", title: "Password and live map menu", items: ["You can change your password in Settings › Profile."] },
];

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
beforeEach(() => {
  resetForTests();
  vi.mocked(markReleasesRead).mockReset();
});

const dialog = () => screen.queryByRole("dialog", { name: "What's new" });
const marker = (c: HTMLElement) => c.querySelector("[data-release-notes]")?.getAttribute("data-release-notes");

describe("ReleaseNotesDialog", () => {
  it("server markup has no dialog, only the undecided marker", () => {
    const html = renderToString(<ReleaseNotesDialog releases={RELEASES} />);
    expect(html).not.toContain("<dialog");
    expect(html).toContain('data-release-notes="pending"');
  });

  it("opens after mount with every unread release: date, title and items", () => {
    const { container } = render(<ReleaseNotesDialog releases={RELEASES} />);
    const d = dialog()!;
    expect(d).toBeInTheDocument();
    expect(marker(container)).toBe("open");
    expect(screen.getByRole("heading", { level: 3, name: "Faster loads list" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Password and live map menu" })).toBeInTheDocument();
    expect(screen.getByText("Dec 1, 2026")).toBeInTheDocument();
    expect(screen.getByText("Nov 17, 2026")).toBeInTheDocument();
    expect(screen.getByText("You can change your password in Settings › Profile.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as read" })).toBeInTheDocument();
  });

  it("stays closed when another dialog is already open at load (a record dialog keeps the screen)", () => {
    const other = document.createElement("dialog");
    other.setAttribute("open", "");
    document.body.appendChild(other);
    try {
      const { container } = render(<ReleaseNotesDialog releases={RELEASES} />);
      expect(dialog()).toBeNull();
      expect(marker(container)).toBe("closed");
    } finally {
      other.remove();
    }
  });

  it("Escape hides it for this page view without calling the action; a remount does not bring it back", () => {
    const first = render(<ReleaseNotesDialog releases={RELEASES} />);
    fireEvent(dialog()!, new Event("cancel", { cancelable: true }));
    expect(dialog()).toBeNull();
    expect(markReleasesRead).not.toHaveBeenCalled();
    first.unmount();
    // Client-side navigation or a layout re-render in the same page view.
    const again = render(<ReleaseNotesDialog releases={RELEASES} />);
    expect(dialog()).toBeNull();
    expect(marker(again.container)).toBe("closed");
  });

  it("the close control hides it without calling the action", () => {
    render(<ReleaseNotesDialog releases={RELEASES} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(dialog()).toBeNull();
    expect(markReleasesRead).not.toHaveBeenCalled();
  });

  it("Mark as read calls the action and closes the dialog", async () => {
    vi.mocked(markReleasesRead).mockResolvedValueOnce({ saved: true });
    const { container } = render(<ReleaseNotesDialog releases={RELEASES} />);
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Mark as read" }).closest("form")!);
    });
    expect(markReleasesRead).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(marker(container)).toBe("closed");
  });

  it("a guard refusal shows its sentence in the dialog, which stays open", async () => {
    vi.mocked(markReleasesRead).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "forbidden" }));
    render(<ReleaseNotesDialog releases={RELEASES} />);
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Mark as read" }).closest("form")!);
    });
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("You don't have access to this.");
  });

  it("a failed save shows the action's sentence and stays open", async () => {
    vi.mocked(markReleasesRead).mockResolvedValueOnce({ error: "We could not save that. Try again." });
    render(<ReleaseNotesDialog releases={RELEASES} />);
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Mark as read" }).closest("form")!);
    });
    expect(dialog()).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("We could not save that. Try again.");
  });
});
