import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { Dialog, DialogCloseLink } from "./dialog";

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

describe("Dialog asks before a changed form is thrown away (fix wave E-1)", () => {
  function renderAsking(question = "Discard your changes?") {
    const utils = render(
      <Dialog open title="T" closeHref="/back" confirmDiscard={{ question }}>
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
          <DialogCloseLink href="/back" className="x">
            Cancel
          </DialogCloseLink>
        </form>
      </Dialog>,
    );
    const dlg = screen.getByRole("dialog", { name: "T" });
    const esc = () => fireEvent(dlg, new Event("cancel", { cancelable: true }));
    const change = (v: string) => fireEvent.change(screen.getByLabelText("Name"), { target: { value: v } });
    return { ...utils, dlg, esc, change };
  }

  it("closes at once while nothing was changed (Esc, the Close link, a backdrop click)", () => {
    const { dlg, esc, change } = renderAsking();
    esc();
    expect(push).toHaveBeenCalledWith("/back");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // A change taken back is no change.
    change("b");
    change("a");
    push.mockClear();
    fireEvent.mouseDown(dlg);
    fireEvent.mouseUp(dlg);
    expect(push).toHaveBeenCalledWith("/back");
    expect(fireEvent.click(screen.getByRole("link", { name: "Close" }))).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Esc on a changed form asks, with Keep editing focused; Keep editing stays, Discard closes", () => {
    const { esc, change } = renderAsking("Discard this load?");
    change("b");
    esc();
    expect(push).not.toHaveBeenCalled();
    const ask = screen.getByRole("alertdialog", { name: "Discard this load?" });
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
    expect(ask).toContainElement(screen.getByRole("button", { name: "Discard" }));

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("b");

    esc();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(push).toHaveBeenCalledWith("/back");
  });

  it("Esc while asking is Keep editing", () => {
    const { esc, change } = renderAsking();
    change("b");
    esc();
    esc();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("the Close link, the Cancel link and a backdrop click on a changed form ask instead of closing", () => {
    const { dlg, change } = renderAsking();
    change("b");
    expect(fireEvent.click(screen.getByRole("link", { name: "Close" }))).toBe(false);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    expect(fireEvent.click(screen.getByRole("link", { name: "Cancel" }))).toBe(false);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    fireEvent.mouseDown(dlg);
    fireEvent.mouseUp(dlg);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("a native close of a changed form reopens the dialog and asks", async () => {
    const { dlg, change } = renderAsking();
    await Promise.resolve(); // the hydration swap's close event
    change("b");
    showModal.mockClear();
    dlg.removeAttribute("open");
    fireEvent(dlg, new Event("close"));
    expect(push).not.toHaveBeenCalled();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("asks nothing without the opt-in", () => {
    render(
      <Dialog open title="T" closeHref="/back">
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
        </form>
      </Dialog>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "b" } });
    screen.getByRole("dialog", { name: "T" }).dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(push).toHaveBeenCalledWith("/back");
  });

  it("a new baseline (a save that went through) makes the current values the unchanged ones", () => {
    const { rerender } = render(
      <Dialog open title="T" closeHref="/back" confirmDiscard={{ question: "Q?", baseline: "v1" }}>
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
        </form>
      </Dialog>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "b" } });
    rerender(
      <Dialog open title="T" closeHref="/back" confirmDiscard={{ question: "Q?", baseline: "v2" }}>
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
        </form>
      </Dialog>,
    );
    screen.getByRole("dialog", { name: "T" }).dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(push).toHaveBeenCalledWith("/back");
  });
});

describe("Dialog focus on open (fix wave E-4)", () => {
  it("focusFirstField puts focus in the first field, not on the Close link", () => {
    render(
      <Dialog open title="T" closeHref="/back" focusFirstField>
        <form>
          <input type="hidden" name="id" value="x" />
          <input aria-label="Customer" name="c" />
          <input aria-label="Other" name="o" />
        </form>
      </Dialog>,
    );
    expect(screen.getByLabelText("Customer")).toHaveFocus();
  });
});

describe("fix round 1", () => {
  it("ruling 1: a dialog without the opt-ins keeps its class list (no layout class added)", () => {
    for (const width of ["md", "lg"] as const) {
      const { unmount } = render(
        <Dialog open title="T" closeHref="/back" width={width}>
          x
        </Dialog>,
      );
      // The phone sheet's classes (docs/mobile.md) all sit under max-md:, so from 768px up the list is the same.
      const classes = screen.getByRole("dialog", { name: "T" }).className.split(" ");
      expect(classes.filter((c) => !c.startsWith("max-md:")).join(" ")).toBe(
        `m-auto max-h-[85vh] w-[calc(100%-32px)] overflow-hidden rounded-panel border border-line bg-raised p-0 text-text shadow-pop ${width === "lg" ? "max-w-2xl" : "max-w-md"}`,
      );
      unmount();
    }
  });

  it("phone: a wide dialog opens as a full-height sheet, a narrow one as a bottom sheet, and `sheet` overrides", () => {
    const cases = [
      { width: "lg", sheet: undefined, want: "full" },
      { width: "md", sheet: undefined, want: "auto" },
      { width: "md", sheet: "full", want: "full" },
      { width: "lg", sheet: "auto", want: "auto" },
    ] as const;
    for (const c of cases) {
      const { unmount } = render(
        <Dialog open title="T" closeHref="/back" width={c.width} sheet={c.sheet}>
          x
        </Dialog>,
      );
      const el = screen.getByRole("dialog", { name: "T" });
      expect(el.dataset.sheet).toBe(c.want);
      expect(el.className).toContain(c.want === "full" ? "max-md:h-[var(--vvh,100dvh)]" : "max-md:mt-auto");
      unmount();
    }
  });

  it("ruling 1: the opt-ins add no class to the dialog element either", () => {
    render(
      <Dialog open title="T" closeHref="/back" confirmDiscard={{ question: "Q?" }} focusFirstField>
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
        </form>
      </Dialog>,
    );
    // Outside the phone classes (max-md:, docs/mobile.md).
    const desktop = screen.getByRole("dialog", { name: "T" }).className.split(" ").filter((c) => !c.startsWith("max-md:")).join(" ");
    expect(desktop).not.toMatch(/\b(relative|absolute|fixed|static|sticky)\b/);
  });

  it("ruling 3: a modified or non-primary click on Close or Cancel is left to the browser; a plain click asks", () => {
    render(
      <Dialog open title="T" closeHref="/back" confirmDiscard={{ question: "Q?" }}>
        <form>
          <input aria-label="Name" name="name" defaultValue="a" />
          <DialogCloseLink href="/back">Cancel</DialogCloseLink>
        </form>
      </Dialog>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "b" } });
    for (const name of ["Close", "Cancel"]) {
      for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        const link = screen.getByRole("link", { name });
        const notPrevented = fireEvent.click(link, mod);
        expect(screen.queryByRole("alertdialog"), `${name} ${JSON.stringify(mod)}`).toBeNull();
        // The browser opens a modified click elsewhere: nothing prevents it.
        if (!("button" in mod)) expect(notPrevented, `${name} ${JSON.stringify(mod)}`).toBe(true);
      }
      expect(fireEvent.click(screen.getByRole("link", { name }))).toBe(false);
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    }
    expect(push).not.toHaveBeenCalled();
  });
});

describe("focus returns to the opener (R-8)", () => {
  it("the element focused when the dialog opened gets focus back when it closes", () => {
    const { rerender } = render(
      <>
        <button type="button">Open</button>
        <Dialog open={false} title="T" closeHref="/back">
          x
        </Dialog>
      </>,
    );
    screen.getByRole("button", { name: "Open" }).focus();
    const tree = (open: boolean) => (
      <>
        <button type="button">Open</button>
        <Dialog open={open} title="T" closeHref="/back">
          x
        </Dialog>
      </>
    );
    rerender(tree(true));
    rerender(tree(false));
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });

  it("with focusFirstField the first field takes the focus, and the opener still gets it back on close", () => {
    const tree = (open: boolean) => (
      <>
        <a href="/settings/team?invite=1">Invite member</a>
        <Dialog open={open} title="Invite member" closeHref="/settings/team" focusFirstField>
          <form>
            <input aria-label="Email" name="email" />
          </form>
        </Dialog>
      </>
    );
    const { rerender } = render(tree(false));
    screen.getByRole("link", { name: "Invite member" }).focus();
    rerender(tree(true));
    expect(screen.getByLabelText("Email")).toHaveFocus();
    rerender(tree(false));
    expect(screen.getByRole("link", { name: "Invite member" })).toHaveFocus();
  });
});

describe("focus when the opener is gone (FL-15)", () => {
  it("the Archive link replaced by Restore: focus lands on the record's heading", () => {
    const tree = (archived: boolean, open: boolean) => (
      <main>
        <h1>Trucks</h1>
        <aside>
          <h2>Truck 1031</h2>
          <footer>{archived ? <button type="button">Restore</button> : <a href="/trucks?id=1&archive=1">Archive</a>}</footer>
        </aside>
        <Dialog open={open} title="Archive truck 1031" closeHref="/trucks?id=1">
          x
        </Dialog>
      </main>
    );
    const { rerender } = render(tree(false, false));
    screen.getByRole("link", { name: "Archive" }).focus();
    rerender(tree(false, true));
    rerender(tree(true, false));
    expect(screen.getByRole("heading", { name: "Truck 1031" })).toHaveFocus();
  });

  it("with no heading around the opener, focus lands on the page's heading", () => {
    const tree = (gone: boolean, open: boolean) => (
      <main>
        <h1>Import</h1>
        <div>{gone ? null : <button type="button">Open</button>}</div>
        <Dialog open={open} title="T" closeHref="/import">
          x
        </Dialog>
      </main>
    );
    const { rerender } = render(tree(false, false));
    screen.getByRole("button", { name: "Open" }).focus();
    rerender(tree(false, true));
    rerender(tree(true, false));
    expect(screen.getByRole("heading", { level: 1, name: "Import" })).toHaveFocus();
  });
});

describe("onClose instead of closeHref (the What's new notice)", () => {
  it("every way of closing calls onClose and nothing navigates; the close control is a button", async () => {
    const onClose = vi.fn();
    render(
      <Dialog open title="Notice" onClose={onClose}>
        <p>inside</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Notice" });
    await Promise.resolve(); // the close event of the hydration swap, ignored
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Close" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    fireEvent.mouseDown(dialog);
    fireEvent.mouseUp(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
    dialog.removeAttribute("open");
    fireEvent(dialog, new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(4);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("Dialog: the browser's Back asks too while the form has changed (QA ops, OPS-2)", () => {
  /** Back as the browser does it: the entry is popped, then popstate. */
  const back = async () => {
    await new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      window.history.back();
    });
  };
  function renderForm(urlDriven = true) {
    const onClose = vi.fn();
    const utils = render(
      urlDriven ? (
        <Dialog open title="T" closeHref="/back" confirmDiscard={{ question: "Discard this load?" }}>
          <form>
            <input aria-label="Name" name="name" defaultValue="a" />
          </form>
        </Dialog>
      ) : (
        <Dialog open title="T" onClose={onClose} confirmDiscard={{ question: "Discard this load?" }}>
          <form>
            <input aria-label="Name" name="name" defaultValue="a" />
          </form>
        </Dialog>
      ),
    );
    const change = (v: string) => fireEvent.change(screen.getByLabelText("Name"), { target: { value: v } });
    return { ...utils, change };
  }

  it("a clean form pushes nothing: Back is the browser's own", () => {
    const before = window.history.length;
    renderForm();
    expect(window.history.length).toBe(before);
  });

  it("a changed form: Back pops only the guard entry, the question comes up and the guard is pushed again", async () => {
    const r = renderForm();
    const before = window.history.length;
    r.change("b");
    expect(window.history.length).toBe(before + 1);
    await back();
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Discard this load?");
    expect(push).not.toHaveBeenCalled();
    // Pushed again: a second Back asks again.
    expect((window.history.state as Record<string, unknown>).__tmsDialogBackGuard).toBeTruthy();
    // Discard goes back for real, past the guard and the dialog's entry.
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(go).toHaveBeenCalledWith(-2);
    expect(push).not.toHaveBeenCalled();
    go.mockRestore();
    r.unmount();
  });

  it("a change taken back: Back carries on", async () => {
    const r = renderForm();
    r.change("b");
    r.change("a");
    const backSpy = vi.spyOn(window.history, "back");
    await back();
    expect(backSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    backSpy.mockRestore();
    r.unmount();
  });

  it("reload asks through beforeunload only while changed", () => {
    const r = renderForm();
    const e1 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e1);
    expect(e1.defaultPrevented).toBe(false);
    r.change("b");
    const e2 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e2);
    expect(e2.defaultPrevented).toBe(true);
    r.unmount();
  });

  it("a dialog that is not in the URL leaves history alone", () => {
    const r = renderForm(false);
    const before = window.history.length;
    r.change("b");
    expect(window.history.length).toBe(before);
    r.unmount();
  });
});
