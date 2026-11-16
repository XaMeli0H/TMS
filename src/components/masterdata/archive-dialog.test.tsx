import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { ArchiveDialog } from "./archive-dialog";

// FL-15: after Archive is confirmed on a card, the Archive link the dialog was
// opened from is replaced by Restore; focus lands on the record's heading.

let navigate: (href: string) => void = () => {};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: (href: string) => navigate(href), push: (href: string) => navigate(href), refresh: vi.fn() }),
  unstable_rethrow: () => {},
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

function Card({ action }: { action: (id: string, archived: boolean) => Promise<void> }) {
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    navigate = (href) => {
      setOpen(false);
      if (href === "/trucks?id=t1") setArchived(true);
    };
  }, []);
  return (
    <main>
      <h1>Trucks</h1>
      <aside>
        <h2>Truck 1031</h2>
        <footer>
          {archived ? (
            <button type="button">Restore</button>
          ) : (
            <a href="/trucks?id=t1&archive=1" onClick={(e) => (e.preventDefault(), setOpen(true))}>
              Archive
            </a>
          )}
        </footer>
      </aside>
      {open ? <ArchiveDialog id="t1" title="Archive truck 1031" consequence="It leaves the live map." refusal={null} action={action} closeHref="/trucks?id=t1" /> : null}
    </main>
  );
}

describe("ArchiveDialog focus", () => {
  it("confirming Archive puts focus on the record's heading, not the top of the page", async () => {
    const action = vi.fn(async () => undefined);
    render(<Card action={action} />);
    const link = screen.getByRole("link", { name: "Archive" });
    link.focus();
    fireEvent.click(link);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    });
    expect(action).toHaveBeenCalledWith("t1", true);
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Truck 1031" })).toHaveFocus();
  });
});
