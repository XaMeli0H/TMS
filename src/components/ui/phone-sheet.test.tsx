import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PHONE_QUERY, SheetOnPhone } from "./phone-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
const realMatch = window.matchMedia;
afterEach(() => {
  cleanup();
  window.matchMedia = realMatch;
});

/** A screen of `phone` width as far as matchMedia goes. */
function screenIs(phone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: q === PHONE_QUERY ? phone : false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
}

describe("SheetOnPhone", () => {
  it("on a desktop renders the form in place, as before (no dialog)", () => {
    screenIs(false);
    render(
      <SheetOnPhone title="Mark INV-1 paid" onClose={() => {}}>
        <form aria-label="Mark INV-1 paid" />
      </SheetOnPhone>,
    );
    expect(screen.getByRole("form", { name: "Mark INV-1 paid" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("on a phone opens the same form in a sheet named by the title", () => {
    screenIs(true);
    render(
      <SheetOnPhone title="Mark INV-1 paid" onClose={() => {}}>
        <form aria-label="Mark INV-1 paid" />
      </SheetOnPhone>,
    );
    const sheet = screen.getByRole("dialog", { name: "Mark INV-1 paid" });
    expect(sheet).toHaveAttribute("data-sheet", "auto");
    expect(sheet).toContainElement(screen.getByRole("form", { name: "Mark INV-1 paid" }));
  });

  it("the server and a screen without matchMedia count as a desktop", () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    render(
      <SheetOnPhone title="T" onClose={() => {}}>
        <p>inside</p>
      </SheetOnPhone>,
    );
    expect(screen.getByText("inside")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
