import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { Dialog } from "./dialog";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }) }));

const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
});

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = showModal;
  // Like browsers, close() fires a "close" event later, as a queued task.
  HTMLDialogElement.prototype.close = function () {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  };
});
beforeEach(() => {
  push.mockClear();
  showModal.mockClear();
});

describe("Dialog", () => {
  it("renders nothing when closed and a labelled dialog with a close link when open", () => {
    const { container, rerender } = render(
      <Dialog open={false} title="Edit load" closeHref="/loads">
        body
      </Dialog>,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <Dialog open title="Edit load" closeHref="/loads">
        <p>body</p>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Edit load" })).toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /close/i })).toHaveAttribute("href", "/loads");
  });

  it("server markup is an open dialog with the title and a working close href", () => {
    const html = renderToString(
      <Dialog open title="Edit load" closeHref="/loads?x=1">
        body
      </Dialog>,
    );
    expect(html).toMatch(/<dialog[^>]*\sopen=""/);
    expect(html).toContain("Edit load");
    expect(html).toContain('href="/loads?x=1"');
  });

  it("upgrades to a modal on hydration: showModal is called exactly once, and the swap does not navigate", () => {
    render(
      <Dialog open title="T" closeHref="/back">
        x
      </Dialog>,
    );
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("navigates to closeHref on Esc (cancel event)", () => {
    render(
      <Dialog open title="T" closeHref="/back">
        x
      </Dialog>,
    );
    screen.getByRole("dialog", { name: "T" }).dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(push).toHaveBeenCalledWith("/back");
  });

  it("navigates on a backdrop click, but not on a drag that starts inside the dialog", () => {
    render(
      <Dialog open title="T" closeHref="/back">
        <p>inside</p>
      </Dialog>,
    );
    const dlg = screen.getByRole("dialog", { name: "T" });
    fireEvent.mouseDown(screen.getByText("inside"));
    fireEvent.mouseUp(dlg);
    expect(push).not.toHaveBeenCalled();
    fireEvent.mouseDown(dlg);
    fireEvent.mouseUp(screen.getByText("inside"));
    expect(push).not.toHaveBeenCalled();
    fireEvent.mouseDown(dlg);
    fireEvent.mouseUp(dlg);
    expect(push).toHaveBeenCalledWith("/back");
  });

  it("navigates when the native dialog closes by itself", async () => {
    render(
      <Dialog open title="T" closeHref="/back">
        x
      </Dialog>,
    );
    const dlg = screen.getByRole("dialog", { name: "T" });
    await Promise.resolve(); // the close event of the hydration swap, ignored
    expect(push).not.toHaveBeenCalled();
    dlg.removeAttribute("open");
    fireEvent(dlg, new Event("close"));
    expect(push).toHaveBeenCalledWith("/back");
  });

  it("keeps closeHref on this site and keeps its query text", () => {
    const { unmount } = render(
      <Dialog open title="T" closeHref="/loads?tab=open&q=a b">
        x
      </Dialog>,
    );
    expect(screen.getByRole("link", { name: /close/i }).getAttribute("href")).toMatch(/^\/loads\?tab=open&q=a(%20| )b$/);
    unmount();
    render(
      <Dialog open title="T" closeHref="//evil.example/x">
        x
      </Dialog>,
    );
    expect(screen.getByRole("link", { name: /close/i })).toHaveAttribute("href", "/");
    fireEvent.mouseDown(screen.getByRole("dialog"));
    fireEvent.mouseUp(screen.getByRole("dialog"));
    expect(push).toHaveBeenCalledWith("/");
  });
});
