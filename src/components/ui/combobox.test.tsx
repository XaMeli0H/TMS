import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode, useActionState, useRef, useState } from "react";
import { renderToString } from "react-dom/server";
import { unitOption } from "@/lib/loads/pickers";
import { Combobox, type ComboOption } from "./combobox";

const UNITS: ComboOption[] = [
  unitOption({ id: "1", unit_number: "1041", holder_name: "Marcus Hill" }),
  unitOption({ id: "2", unit_number: "1042", holder_name: null }),
  unitOption({ id: "3", unit_number: "1033", holder_name: null }),
];

const input = () => screen.getByRole("combobox") as HTMLInputElement;
const hidden = (container: HTMLElement, name = "truck_id") => container.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement;
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const key = (k: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(input(), { key: k, ...init });
const labels = () => screen.queryAllByRole("option").map((o) => o.textContent);
const popup = () => screen.getByTestId("combobox-popup");

/** Resolves when its `resolve` is called: a search answer under the test's control. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((ok, bad) => {
    resolve = ok;
    reject = bad;
  });
  return { promise, resolve, reject };
}

/** Lets resolved promises run their continuations inside act. */
const flush = () => act(async () => {});

afterEach(() => {
  vi.useRealTimers();
});

describe("Combobox, fixed list", () => {
  it("filters a fixed list as you type and selects with arrows and Enter", async () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} onChange={onChange} />);
    type("104");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("1041");
    expect(screen.getAllByRole("option")[1]).toHaveTextContent("1042");
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    expect(hidden(container).value).toBe("2");
    expect(input().value).toBe("1042");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(UNITS[1]);
  });

  it("Esc cancels: closes the list and restores the value's label, also over erased text, and never clears the value", () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    const { container } = render(
      <div onKeyDown={(e) => outer(e.key)}>
        <Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />
      </div>,
    );
    expect(input().value).toBe("1041");
    type("10");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("1041");
    expect(hidden(container).value).toBe("1");
    // Erased text: Esc brings the label back; the value stays, no onChange.
    type("");
    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(false);
    expect(input().value).toBe("1041");
    expect(hidden(container).value).toBe("1");
    expect(onChange).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    // Nothing left to undo: the next Esc reaches the surrounding dialog.
    expect(fireEvent.keyDown(input(), { key: "Escape" })).toBe(true);
    expect(outer).toHaveBeenCalledWith("Escape");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Esc that has something to do does not reach a surrounding dialog; one that has nothing to do does", () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={(e) => outer(e.key)}>
        <Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />
      </div>,
    );
    type("10");
    const first = fireEvent.keyDown(input(), { key: "Escape" });
    expect(first).toBe(false); // default prevented: a native <dialog> does not close
    expect(outer).not.toHaveBeenCalled();
    expect(input().value).toBe("1041");
    const second = fireEvent.keyDown(input(), { key: "Escape" });
    expect(second).toBe(true);
    expect(outer).toHaveBeenCalledWith("Escape");
  });

  it("wires the ARIA combobox pattern", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    const box = input();
    expect(box).toHaveAttribute("aria-expanded", "false");
    expect(box).toHaveAttribute("aria-autocomplete", "list");
    expect(box).not.toHaveAttribute("aria-activedescendant");
    expect(screen.getByLabelText("Truck", { selector: "input" })).toBe(box);
    type("10");
    expect(box).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox");
    expect(box).toHaveAttribute("aria-controls", list.id);
    key("ArrowDown");
    const active = screen.getAllByRole("option")[0];
    expect(box).toHaveAttribute("aria-activedescendant", active.id);
    expect(active).toHaveAttribute("aria-selected", "false");
    key("ArrowUp"); // wraps to the last
    expect(box).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[2].id);
    key("ArrowDown"); // wraps to the first
    expect(box).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
  });

  it("marks the current value aria-selected and scrolls the active option into view", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      render(<Combobox name="truck_id" label="Truck" value={UNITS[1]} options={UNITS} />);
      key("ArrowDown"); // opens with every option
      const opts = screen.getAllByRole("option");
      expect(opts.map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
      expect(scroll).toHaveBeenCalled();
      expect(scroll.mock.contexts.at(-1)).toBe(opts[0]);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("Tab leaves without changing the value; blur with unmatched text restores it", () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />);
    type("1033");
    key("ArrowDown");
    key("Tab");
    fireEvent.blur(input());
    expect(input().value).toBe("1041");
    expect(hidden(container).value).toBe("1");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears the value when the text is erased and the field left", () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />);
    type("");
    fireEvent.blur(input());
    expect(hidden(container).value).toBe("");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("the clear button empties the value and is not a submit button", () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />);
    const clear = screen.getByRole("button", { name: "Clear Truck" });
    expect(clear).toHaveAttribute("type", "button");
    expect(clear).toHaveAttribute("tabindex", "-1");
    fireEvent.click(clear);
    expect(hidden(container).value).toBe("");
    expect(input().value).toBe("");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("selects with the pointer: mousedown keeps focus, click selects", () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} onChange={onChange} />);
    input().focus();
    type("10");
    const opt = screen.getAllByRole("option")[2];
    const down = fireEvent.mouseDown(opt);
    expect(down).toBe(false); // default prevented: the input does not blur
    fireEvent.click(opt);
    expect(hidden(container).value).toBe("3");
    expect(input().value).toBe("1033");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input());
  });

  it("shows No matches and never offers it as an option", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    type("zzz");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(within(popup()).getByText("No matches")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No matches");
    key("ArrowDown");
    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });

  it("announces the result count through a polite live region", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    type("104");
    expect(status).toHaveTextContent("2 results");
    type("1041");
    expect(status).toHaveTextContent("1 result");
  });

  it("disabled: no typing, no list, nothing posted", () => {
    const { container } = render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} disabled />);
    expect(input()).toBeDisabled();
    expect(hidden(container)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
  });

  it("shows the error and associates it with the input", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} error="Required." />);
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(input()).toHaveAccessibleDescription("Required.");
  });

  it("renders on the server with the value's text and hidden input", () => {
    const html = renderToString(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    expect(html).toContain('value="1041"');
    expect(html).toContain('type="hidden" name="truck_id" value="1"');
  });

  it("marks a bad-tone option's detail", () => {
    const opts: ComboOption[] = [{ value: "p", label: "Dock 9", detail: "Chicago, IL · banned", tone: "bad" }];
    render(<Combobox name="place" label="Place" value={null} options={opts} />);
    type("dock");
    expect(screen.getByText("Chicago, IL · banned")).toHaveClass("text-bad");
  });

  it("a blocked option is listed with its reason, aria-disabled, and neither a click nor Enter chooses it", () => {
    const onChange = vi.fn();
    const opts: ComboOption[] = [
      { value: "a", label: "Hector Salinas · suspended", blocked: "Can't assign: not active" },
      { value: "b", label: "Rosa Jimenez" },
    ];
    const { container } = render(<Combobox name="driver_id" label="Driver" value={null} options={opts} onChange={onChange} />);
    type("s");
    const [off, on] = screen.getAllByRole("option");
    expect(off).toHaveAttribute("aria-disabled", "true");
    expect(on).not.toHaveAttribute("aria-disabled");
    expect(within(off).getByText("Can't assign: not active")).toHaveClass("text-bad");
    fireEvent.click(off);
    expect(hidden(container, "driver_id").value).toBe("");
    key("ArrowDown");
    key("Enter");
    expect(hidden(container, "driver_id").value).toBe("");
    // The list stays open on it; the next option is chosen as usual.
    expect(screen.getByRole("listbox")).toBeVisible();
    key("ArrowDown");
    key("Enter");
    expect(hidden(container, "driver_id").value).toBe("b");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("a blocked option that is already the value stays choosable (the load's own crew)", () => {
    const own: ComboOption = { value: "a", label: "Hector Salinas · suspended", blocked: "Can't assign: not active" };
    const { container } = render(<Combobox name="driver_id" label="Driver" value={own} options={[own]} />);
    key("ArrowDown");
    expect(screen.getByRole("option")).not.toHaveAttribute("aria-disabled");
    key("Enter");
    expect(hidden(container, "driver_id").value).toBe("a");
  });
});

describe("Combobox, keyboard and composition inside a form", () => {
  it("Enter with the list open selects and does not submit; with the list closed it submits", () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={submit}>
        <Combobox name="truck_id" label="Truck" value={null} options={UNITS} />
        <button type="submit">Save</button>
      </form>,
    );
    type("104");
    key("ArrowDown");
    const open = fireEvent.keyDown(input(), { key: "Enter" });
    expect(open).toBe(false);
    expect(input().value).toBe("1041");
    // Closed: Enter is not prevented, so the browser's implicit submission runs.
    const closed = fireEvent.keyDown(input(), { key: "Enter" });
    expect(closed).toBe(true);
    // The combobox never adds a submit button of its own.
    expect(screen.getAllByRole("button").filter((b) => b.getAttribute("type") !== "button").map((b) => b.textContent)).toEqual(["Save"]);
  });

  it("Enter with the list open and nothing active closes the list without submitting and settles the text", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    type("104");
    expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(false);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("");
  });

  it("ignores keys and text during IME composition", () => {
    const onChange = vi.fn();
    const { container } = render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} onChange={onChange} />);
    type("10");
    key("ArrowDown");
    fireEvent.compositionStart(input());
    key("Enter", { isComposing: true });
    key("Enter", { keyCode: 229 });
    expect(hidden(container).value).toBe("");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.compositionEnd(input());
  });

  it("does not search mid-composition and searches the composed text at the end", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async (q: string) => [{ value: q, label: q }]);
    render(<Combobox name="c" label="Customer" value={null} search={search} />);
    fireEvent.compositionStart(input());
    type("ab");
    type("abc");
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input(), { data: "abc" });
    await act(async () => vi.advanceTimersByTime(200));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("abc");
  });

  it("initialText: an empty async field starts with the text and searches it when opened, posting nothing until a pick", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async (q: string) => [{ value: "p1", label: q }]);
    const { container } = render(<Combobox name="place_id" label="Place" value={null} search={search} initialText="12 Main St, Joliet, IL 60431" />);
    expect(input().value).toBe("12 Main St, Joliet, IL 60431");
    expect(hidden(container, "place_id").value).toBe("");
    fireEvent.focus(input());
    fireEvent.click(input());
    await act(async () => vi.advanceTimersByTime(250));
    expect(search).toHaveBeenCalledWith("12 Main St, Joliet, IL 60431");
    vi.useRealTimers();
  });

  it("survives a form reset: the text, the hidden value and the selection agree with the value prop", async () => {
    function Host() {
      const [v] = useState<ComboOption | null>(UNITS[0]);
      return (
        <form data-testid="f">
          <Combobox name="truck_id" label="Truck" value={v} options={UNITS} />
        </form>
      );
    }
    const { container } = render(<Host />);
    type("1033");
    key("ArrowDown");
    key("Enter");
    expect(hidden(container).value).toBe("3");
    await act(async () => {
      (screen.getByTestId("f") as HTMLFormElement).reset();
    });
    await flush();
    expect(hidden(container).value).toBe("1");
    expect(input().value).toBe("1041");
    expect(screen.queryByRole("listbox")).toBeNull();
    // And it keeps working afterwards.
    type("1042");
    key("ArrowDown");
    key("Enter");
    expect(hidden(container).value).toBe("2");
    expect(input().value).toBe("1042");
  });

  it("restores the posted value when React resets the form after a failed action and the fields remount", async () => {
    // Like EntityForm: the action returns the posted values; the fields are keyed on them.
    type State = { values?: Record<string, string> };
    async function action(_prev: State, form: FormData): Promise<State> {
      return { values: { truck_id: String(form.get("truck_id") ?? "") } };
    }
    function Host() {
      const [state, formAction] = useActionState(action, {} as State);
      const posted = state.values?.truck_id;
      const value = posted === undefined ? UNITS[0] : (UNITS.find((u) => u.value === posted) ?? null);
      return (
        <form action={formAction}>
          <div key={JSON.stringify(state.values ?? null)}>
            <Combobox name="truck_id" label="Truck" value={value} options={UNITS} />
          </div>
          <button type="submit">Save</button>
        </form>
      );
    }
    const { container } = render(<Host />);
    type("1033");
    key("ArrowDown");
    key("Enter");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await flush();
    expect(hidden(container).value).toBe("3");
    expect(input().value).toBe("1033");
    // A second failed save with the same values: no remount, but React resets the form again.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await flush();
    expect(hidden(container).value).toBe("3");
    expect(input().value).toBe("1033");
  });

  it("follows a new value prop (controlled use)", () => {
    const { container, rerender } = render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    rerender(<Combobox name="truck_id" label="Truck" value={UNITS[2]} options={UNITS} />);
    expect(input().value).toBe("1033");
    expect(hidden(container).value).toBe("3");
    rerender(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    expect(input().value).toBe("");
    expect(hidden(container).value).toBe("");
  });
});

describe("Combobox, async search", () => {
  it("searches after 200 ms and drops an out-of-order answer", async () => {
    vi.useFakeTimers();
    const tq = deferred<ComboOption[]>();
    const tql = deferred<ComboOption[]>();
    const search = vi.fn((q: string) => (q === "tq" ? tq.promise : tql.promise));
    render(<Combobox name="customer_id" label="Customer" value={null} search={search} />);
    type("tq");
    await act(async () => vi.advanceTimersByTime(199));
    expect(search).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    expect(search).toHaveBeenCalledWith("tq");
    type("tql");
    await act(async () => vi.advanceTimersByTime(200));
    expect(search).toHaveBeenCalledWith("tql");
    await act(async () => tql.resolve([{ value: "c2", label: "TQL", detail: "MC 411122" }]));
    expect(labels()).toEqual(["TQLMC 411122"]);
    await act(async () => tq.resolve([{ value: "c1", label: "TQ Freight" }, { value: "c2", label: "TQL" }]));
    expect(labels()).toEqual(["TQLMC 411122"]);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("debounces rapid typing into one request", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    render(<Combobox name="c" label="Customer" value={null} search={search} />);
    for (const t of ["t", "tq", "tql", "tql ", "tql l", "tql lo"]) {
      type(t);
      await act(async () => vi.advanceTimersByTime(80));
    }
    await act(async () => vi.advanceTimersByTime(200));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("tql lo");
  });

  it("never calls the server below the minimum; says what to type", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    render(<Combobox name="c" label="Customer" value={null} search={search} />);
    type(" t ");
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
    expect(within(popup()).getByText("Type at least 2 characters")).toBeInTheDocument();
  });

  it("honours minChars", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    render(<Combobox name="c" label="Customer" value={null} search={search} minChars={3} />);
    type("tq");
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
    expect(within(popup()).getByText("Type at least 3 characters")).toBeInTheDocument();
  });

  it("while a newer query is pending, the previous query's options are not shown", async () => {
    vi.useFakeTimers();
    const first = deferred<ComboOption[]>();
    const second = deferred<ComboOption[]>();
    const search = vi.fn((q: string) => (q === "tq" ? first.promise : second.promise));
    render(<Combobox name="c" label="Customer" value={null} search={search} />);
    type("tq");
    await act(async () => vi.advanceTimersByTime(200));
    await act(async () => first.resolve([{ value: "c1", label: "TQ Freight" }]));
    expect(labels()).toEqual(["TQ Freight"]);
    type("tqx");
    expect(labels()).toEqual([]);
    expect(within(popup()).getByText("Searching…")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(200));
    expect(labels()).toEqual([]);
    expect(within(popup()).getByText("Searching…")).toBeInTheDocument();
    await act(async () => second.resolve([]));
    expect(within(popup()).getByText("No matches")).toBeInTheDocument();
  });

  it("a failed search shows a quiet row, never an unhandled rejection", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => {
      throw new Error("search_failed");
    });
    render(<Combobox name="c" label="Customer" value={null} search={search} />);
    type("tql");
    await act(async () => vi.advanceTimersByTime(200));
    await flush();
    expect(within(popup()).getByText("Could not search. Try again.")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toEqual([]);
    // Typing again retries.
    search.mockResolvedValueOnce([{ value: "c1", label: "TQL" }] as never);
    type("tql ");
    type("tqlo");
    await act(async () => vi.advanceTimersByTime(200));
    await flush();
    expect(labels()).toEqual(["TQL"]);
  });

  it("does not set state after unmount while a request is pending", async () => {
    vi.useFakeTimers();
    const pending = deferred<ComboOption[]>();
    const search = vi.fn(() => pending.promise);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { unmount } = render(<Combobox name="c" label="Customer" value={null} search={search} />);
    type("tql");
    await act(async () => vi.advanceTimersByTime(200));
    unmount();
    await act(async () => pending.resolve([{ value: "c1", label: "TQL" }]));
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("an unmount before the debounce fires never calls the server", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    const { unmount } = render(<Combobox name="c" label="Customer" value={null} search={search} />);
    type("tql");
    unmount();
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
  });

  it("selects an async option and keeps its data", async () => {
    vi.useFakeTimers();
    const place = { id: "p1", timezone: "America/Chicago" };
    const search = vi.fn(async () => [{ value: "p1", label: "Dock 9", detail: "Chicago, IL · banned", tone: "bad" as const, data: place }]);
    const onChange = vi.fn();
    const { container } = render(<Combobox name="place_id" label="Place" value={null} search={search} onChange={onChange} />);
    type("dock");
    await act(async () => vi.advanceTimersByTime(200));
    await flush();
    key("ArrowDown");
    key("Enter");
    expect(hidden(container, "place_id").value).toBe("p1");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ data: place }));
  });

  it("opening with the arrow key on an async picker asks for text rather than searching", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    render(<Combobox name="c" label="Customer" value={{ value: "c1", label: "TQL" }} search={search} />);
    key("ArrowDown");
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).not.toHaveBeenCalled();
    expect(within(popup()).getByText("Type at least 2 characters")).toBeInTheDocument();
  });
});

// ── Fix round 1: what the form posts is what the field shows ──────────────
//
// jsdom has no implicit submission: like a browser, a cancelable Enter keydown
// that was not prevented submits the form (requestSubmit).

describe("Combobox, what the form posts", () => {
  type Posted = string | null;
  /** A form whose onSubmit records what it would post; returns the records (null = submit event never reached React). */
  function renderForm(el: React.ReactNode) {
    const posted: Posted[] = [];
    const utils = render(
      <form
        data-testid="form"
        onSubmit={(e) => {
          e.preventDefault();
          posted.push(String(new FormData(e.currentTarget).get("truck_id") ?? ""));
        }}
      >
        {el}
        <button type="submit">Save</button>
      </form>,
    );
    const form = screen.getByTestId("form") as HTMLFormElement;
    /** Enter in the field as a browser handles it: not prevented → implicit submission. */
    const enter = () => {
      let notPrevented = true;
      act(() => {
        notPrevented = fireEvent.keyDown(input(), { key: "Enter" });
      });
      if (notPrevented) act(() => form.requestSubmit());
      return notPrevented;
    };
    return { ...utils, posted, form, enter };
  }

  it("probe 1: typed other text, Enter, Enter → posts the value the field shows", () => {
    const { posted, enter, container } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    type("1033");
    expect(enter()).toBe(false); // list open, nothing active: closes, does not submit
    expect(input().value).toBe("1041");
    expect(enter()).toBe(true);
    expect(posted).toEqual(["1"]);
    expect(input().value).toBe("1041");
    expect(hidden(container).value).toBe("1");
  });

  it("probe 2: erased text, Enter, Enter → posts no value and the field is empty", () => {
    const onChange = vi.fn();
    const { posted, enter } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />);
    type("");
    expect(enter()).toBe(false);
    expect(enter()).toBe(true);
    expect(posted).toEqual([""]);
    expect(input().value).toBe("");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("probe 3 (async): typed text while searching, Enter, Enter → posts the shown value; the search never fires", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => [{ value: "acme", label: "Acme" }]);
    const posted: string[] = [];
    render(
      <form
        data-testid="form"
        onSubmit={(e) => {
          e.preventDefault();
          posted.push(String(new FormData(e.currentTarget).get("customer_id") ?? ""));
        }}
      >
        <Combobox name="customer_id" label="Customer" value={{ value: "tql", label: "TQL" }} search={search} />
      </form>,
    );
    const form = screen.getByTestId("form") as HTMLFormElement;
    type("acme");
    expect(within(popup()).getByText("Searching…")).toBeInTheDocument();
    // Enter while the search is pending: settles, never submits.
    expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(false);
    expect(input().value).toBe("TQL");
    expect(screen.queryByRole("listbox")).toBeNull();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(search).not.toHaveBeenCalled();
    const again = fireEvent.keyDown(input(), { key: "Enter" });
    expect(again).toBe(true);
    act(() => form.requestSubmit());
    expect(posted).toEqual(["tql"]);
  });

  it("Esc with typed text, then Enter → posts the shown value; a scheduled search does not fire", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    const posted: string[] = [];
    render(
      <form
        data-testid="form"
        onSubmit={(e) => {
          e.preventDefault();
          posted.push(String(new FormData(e.currentTarget).get("customer_id") ?? ""));
        }}
      >
        <Combobox name="customer_id" label="Customer" value={{ value: "tql", label: "TQL" }} search={search} />
      </form>,
    );
    type("acme");
    key("Escape");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(search).not.toHaveBeenCalled();
    expect(input().value).toBe("TQL");
    expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(true);
    act(() => (screen.getByTestId("form") as HTMLFormElement).requestSubmit());
    expect(posted).toEqual(["tql"]);
  });

  it("closing the list by clicking the field settles the text too", () => {
    const { posted, enter } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    type("1033");
    fireEvent.click(input()); // toggles the open list closed
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("1041");
    expect(enter()).toBe(true);
    expect(posted).toEqual(["1"]);
  });

  it("a click on Save with other text in the field stops that submission and restores the text; the next one posts it", () => {
    const { posted, form } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    type("1033");
    const submitted = vi.fn();
    // Capturing, registered after the picker's own listener: it sees the verdict (a bubbling one is not reached at all).
    form.addEventListener("submit", (e) => submitted(e.defaultPrevented), true);
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(posted).toEqual([]);
    expect(submitted).toHaveBeenCalledWith(true);
    expect(input().value).toBe("1041");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(posted).toEqual(["1"]);
  });

  it("a click on Save with the text erased posts no value (the field shows none)", () => {
    const onChange = vi.fn();
    const { posted, container } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} onChange={onChange} />);
    type("");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(posted).toEqual([""]);
    expect(input().value).toBe("");
    expect(hidden(container).value).toBe("");
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("requestSubmit with other text is stopped too (a form action never runs)", async () => {
    const action = vi.fn(async () => {});
    render(
      <form action={action} data-testid="form">
        <Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />
      </form>,
    );
    type("1033");
    await act(async () => (screen.getByTestId("form") as HTMLFormElement).requestSubmit());
    expect(action).not.toHaveBeenCalled();
    expect(input().value).toBe("1041");
    await act(async () => (screen.getByTestId("form") as HTMLFormElement).requestSubmit());
    expect(action).toHaveBeenCalledTimes(1);
    expect((action.mock.calls[0] as unknown as [FormData])[0].get("truck_id")).toBe("1");
  });

  it("a failed save of a form that derives the value from the returned values without remounting shows and posts the new choice", async () => {
    type State = { values?: Record<string, string> };
    const seen: string[] = [];
    async function action(_prev: State, form: FormData): Promise<State> {
      seen.push(String(form.get("truck_id")));
      return { values: { truck_id: String(form.get("truck_id") ?? "") } };
    }
    function Host() {
      const [state, formAction] = useActionState(action, {} as State);
      const posted = state.values?.truck_id;
      const value = posted === undefined ? UNITS[0] : (UNITS.find((u) => u.value === posted) ?? null);
      return (
        <form action={formAction}>
          <Combobox name="truck_id" label="Truck" value={value} options={UNITS} />
          <button type="submit">Save</button>
        </form>
      );
    }
    const { container } = render(<Host />);
    type("1033");
    key("ArrowDown");
    key("Enter");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await flush();
    expect(input().value).toBe("1033");
    expect(hidden(container).value).toBe("3");
    // Second failed save, same values.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await flush();
    expect(input().value).toBe("1033");
    expect(hidden(container).value).toBe("3");
    // A different choice, third save.
    type("1042");
    key("ArrowDown");
    key("Enter");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    await flush();
    expect(input().value).toBe("1042");
    expect(hidden(container).value).toBe("2");
    expect(seen).toEqual(["3", "3", "2"]);
  });

  it("a native form.reset() still returns to the value prop; a new value prop is still adopted", async () => {
    const { container, form, rerender } = renderForm(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    type("1042");
    key("ArrowDown");
    key("Enter");
    expect(hidden(container).value).toBe("2");
    await act(async () => form.reset());
    await flush();
    expect(input().value).toBe("1041");
    expect(hidden(container).value).toBe("1");
    rerender(
      <form data-testid="form">
        <Combobox name="truck_id" label="Truck" value={UNITS[2]} options={UNITS} />
        <button type="submit">Save</button>
      </form>,
    );
    expect(input().value).toBe("1033");
    expect(hidden(container).value).toBe("3");
    await act(async () => form.reset());
    await flush();
    expect(input().value).toBe("1033");
    expect(hidden(container).value).toBe("3");
  });
});

// ── Fix round 2: a parent may submit the form from inside onChange ────────
//
// The picker brings its own state (hidden input, the text and selection the
// submit guard reads) up to date before it calls onChange, so such a submit
// posts the new value once and is not stopped.

describe.each([
  ["", false],
  [" (StrictMode)", true],
])("Combobox, a parent that submits from onChange%s", (_title, strict) => {
  const wrap = (el: React.ReactNode) => (strict ? <StrictMode>{el}</StrictMode> : el);

  /** A form posting `name`; the picker's onChange optionally sets the parent's state, then submits. */
  function AutoSubmit(p: { controlled?: boolean; initial: ComboOption | null; source: { options: ComboOption[] } | { search: (q: string) => Promise<ComboOption[]> }; posted: string[]; changes: (ComboOption | null)[]; stopped: boolean[] }) {
    const formRef = useRef<HTMLFormElement>(null);
    const [v, setV] = useState<ComboOption | null>(p.initial);
    return (
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          p.posted.push(String(new FormData(e.currentTarget).get("pick") ?? ""));
        }}
      >
        <Combobox
          name="pick"
          label="Pick"
          value={p.controlled ? v : p.initial}
          {...p.source}
          onChange={(o) => {
            p.changes.push(o);
            if (p.controlled) setV(o);
            formRef.current!.requestSubmit();
          }}
        />
      </form>
    );
  }

  function setup(opts: { controlled?: boolean; initial?: ComboOption | null; source?: { options: ComboOption[] } | { search: (q: string) => Promise<ComboOption[]> } } = {}) {
    const posted: string[] = [];
    const changes: (ComboOption | null)[] = [];
    const stopped: boolean[] = [];
    const utils = render(
      wrap(<AutoSubmit controlled={opts.controlled} initial={opts.initial === undefined ? UNITS[0] : opts.initial} source={opts.source ?? { options: UNITS }} posted={posted} changes={changes} stopped={stopped} />),
    );
    const form = utils.container.querySelector("form") as HTMLFormElement;
    // Capturing, after the picker's own listener: sees whether the guard stopped the submission.
    form.addEventListener("submit", (e) => stopped.push(e.defaultPrevented), true);
    return { ...utils, posted, changes, stopped, form };
  }

  for (const controlled of [false, true]) {
    const who = controlled ? "a controlled parent" : "a parent with a fixed value prop";
    it(`${who}: a click on an option posts the new id once and shows its label`, () => {
      const { posted, changes, stopped, container } = setup({ controlled });
      type("103");
      const opt = screen.getAllByRole("option").find((o) => o.textContent?.startsWith("1033"))!;
      fireEvent.mouseDown(opt);
      act(() => {
        fireEvent.click(opt);
      });
      expect(posted).toEqual(["3"]);
      expect(stopped).toEqual([false]);
      expect(changes).toEqual([UNITS[2]]);
      expect(input().value).toBe("1033");
      expect(hidden(container, "pick").value).toBe("3");
    });

    it(`${who}: ArrowDown and Enter post the new id once and show its label`, () => {
      const { posted, changes, stopped, container } = setup({ controlled });
      type("103");
      key("ArrowDown");
      act(() => {
        key("Enter");
      });
      expect(posted).toEqual(["3"]);
      expect(stopped).toEqual([false]);
      expect(changes).toEqual([UNITS[2]]);
      expect(input().value).toBe("1033");
      expect(hidden(container, "pick").value).toBe("3");
    });
  }

  it("erase and Tab: posts an empty value once, onChange(null) once", () => {
    const { posted, changes, stopped, container } = setup();
    type("");
    act(() => {
      key("Tab");
    });
    fireEvent.blur(input()); // the browser blurs after Tab
    expect(posted).toEqual([""]);
    expect(stopped).toEqual([false]);
    expect(changes).toEqual([null]);
    expect(input().value).toBe("");
    expect(hidden(container, "pick").value).toBe("");
  });

  it("erase and Enter: posts an empty value once, onChange(null) once", () => {
    const { posted, changes, stopped, form } = setup();
    type("");
    let notPrevented = true;
    act(() => {
      notPrevented = fireEvent.keyDown(input(), { key: "Enter" });
    });
    if (notPrevented) act(() => form.requestSubmit());
    expect(posted).toEqual([""]);
    expect(stopped).toEqual([false]);
    expect(changes).toEqual([null]);
    expect(input().value).toBe("");
  });

  it("the clear button: posts an empty value once, onChange(null) once", () => {
    const { posted, changes, stopped, container } = setup();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Clear Pick" }));
    });
    expect(posted).toEqual([""]);
    expect(stopped).toEqual([false]);
    expect(changes).toEqual([null]);
    expect(input().value).toBe("");
    expect(hidden(container, "pick").value).toBe("");
  });

  it("an async picker: choosing a result posts its id once", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => [{ value: "c9", label: "Acme Freight" }]);
    const { posted, changes, stopped, container } = setup({ initial: { value: "tql", label: "TQL" }, source: { search } });
    type("acme");
    await act(async () => vi.advanceTimersByTime(200));
    await flush();
    key("ArrowDown");
    act(() => {
      key("Enter");
    });
    expect(posted).toEqual(["c9"]);
    expect(stopped).toEqual([false]);
    expect(changes).toEqual([{ value: "c9", label: "Acme Freight" }]);
    expect(input().value).toBe("Acme Freight");
    expect(hidden(container, "pick").value).toBe("c9");
  });
});

describe("Combobox, case and spacing count as settled", () => {
  const CUSTOMERS: ComboOption[] = [
    { value: "tql", label: "TQL" },
    { value: "c2", label: "Acme Freight" },
  ];
  function setup() {
    const posted: string[] = [];
    const utils = render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          posted.push(String(new FormData(e.currentTarget).get("customer_id") ?? ""));
        }}
      >
        <Combobox name="customer_id" label="Customer" value={CUSTOMERS[0]} options={CUSTOMERS} />
      </form>,
    );
    const form = utils.container.querySelector("form") as HTMLFormElement;
    return { ...utils, posted, form };
  }

  for (const typed of ["tql", "  tql  ", "Tql", "T Q L"]) {
    const settles = typed !== "T Q L";
    it(`"${typed}" against "TQL" ${settles ? "posts the value on the first submit" : "really differs: that submission is stopped"}`, () => {
      const { posted, form } = setup();
      type(typed);
      act(() => form.requestSubmit());
      expect(posted).toEqual(settles ? ["tql"] : []);
      expect(input().value).toBe("TQL");
      act(() => form.requestSubmit());
      expect(posted).toEqual(settles ? ["tql", "tql"] : ["tql"]);
    });
  }

  it("text that really differs still stops that one submission", () => {
    const { posted, form } = setup();
    type("acme");
    act(() => form.requestSubmit());
    expect(posted).toEqual([]);
    expect(input().value).toBe("TQL");
  });

  // Task 7 folded fix: the case-and-spacing branch also closes the list and cancels the search.
  it("a programmatic submit with the list open and \"tql\" typed posts the value and leaves the list closed", () => {
    const { posted, form } = setup();
    type("tql");
    expect(input()).toHaveAttribute("aria-expanded", "true");
    act(() => form.requestSubmit());
    expect(posted).toEqual(["tql"]);
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(popup()).not.toBeVisible();
  });

  it("on an async picker no search fires after that submit", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => CUSTOMERS);
    const posted: string[] = [];
    const { container } = render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          posted.push(String(new FormData(e.currentTarget).get("customer_id") ?? ""));
        }}
      >
        <Combobox name="customer_id" label="Customer" value={CUSTOMERS[0]} search={search} />
      </form>,
    );
    const form = container.querySelector("form") as HTMLFormElement;
    type("tql");
    expect(input()).toHaveAttribute("aria-expanded", "true");
    act(() => form.requestSubmit());
    expect(posted).toEqual(["tql"]);
    expect(input()).toHaveAttribute("aria-expanded", "false");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(search).not.toHaveBeenCalled();
  });
});

// ── Fix wave W2, item 4: an empty room explains itself ──
describe("Combobox, nothing to choose from at all", () => {
  const EMPTY = { text: "No customers yet.", under: { label: "Customers", href: "/customers?new=1" }, note: "Your entries here are not kept." };

  it("a fixed list with no options says what to do, with a link, instead of No matches", () => {
    render(<Combobox name="driver_id" label="Driver" value={null} options={[]} empty={{ text: "No drivers yet.", under: { label: "Drivers", href: "/drivers?new=1" } }} />);
    fireEvent.click(input());
    expect(popup()).toHaveTextContent("No drivers yet. Add one under Drivers.");
    expect(within(popup()).getByText("Drivers").closest("a")).toHaveAttribute("href", "/drivers?new=1");
    expect(within(popup()).queryByText("No matches")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("No drivers yet. Add one under Drivers.");
  });

  it("without a link the sentence stands alone", () => {
    render(<Combobox name="driver_id" label="Driver" value={null} options={[]} empty={{ text: "No drivers yet." }} />);
    fireEvent.click(input());
    expect(popup()).toHaveTextContent(/^No drivers yet\.$/);
    expect(popup().querySelector("a")).toBeNull();
  });

  it("a fixed list that has options still says No matches for what was typed", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} empty={{ text: "No trucks yet." }} />);
    type("zz");
    expect(within(popup()).getByText("No matches")).toBeInTheDocument();
    expect(within(popup()).queryByText("No trucks yet.")).toBeNull();
  });

  it("an async picker told the room has none says so before and after typing", async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => []);
    render(<Combobox name="customer_id" label="Customer" value={null} search={search} empty={EMPTY} />);
    fireEvent.click(input());
    expect(popup()).toHaveTextContent("No customers yet. Add one under Customers. Your entries here are not kept.");
    expect(within(popup()).queryByText("Type at least 2 characters")).toBeNull();
    type("tq");
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(popup()).toHaveTextContent("No customers yet. Add one under Customers.");
    expect(within(popup()).queryByText("No matches")).toBeNull();
  });

  it("without the prop nothing changes: an async picker asks for text, then says No matches", async () => {
    vi.useFakeTimers();
    render(<Combobox name="customer_id" label="Customer" value={null} search={async () => []} />);
    fireEvent.click(input());
    expect(within(popup()).getByText("Type at least 2 characters")).toBeInTheDocument();
    type("tq");
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(within(popup()).getByText("No matches")).toBeInTheDocument();
  });
});

// ── Fix round 1, ruling 3: the "add one" link is reachable, as the field's hint ──
describe("Combobox, the empty room's link as the field's hint", () => {
  const EMPTY = { text: "No customers yet.", under: { label: "Customers", href: "/customers?new=1" }, note: "Your entries here are not kept." };

  it("an async picker told the room has none: a real link below the field, outside the popup, described by the field", () => {
    render(<Combobox name="customer_id" label="Customer" value={null} search={async () => []} empty={EMPTY} />);
    const link = screen.getByRole("link", { name: "Customers" });
    expect(link).toHaveAttribute("href", "/customers?new=1");
    expect(link).not.toHaveAttribute("tabindex");
    expect(popup().contains(link)).toBe(false);
    const hint = link.closest("p") as HTMLElement;
    expect(hint).toHaveTextContent("Add one under Customers. Your entries here are not kept.");
    expect(input().getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
  });

  it("a fixed list shows it only while it has no options; no right to add, no hint", () => {
    const { unmount } = render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} empty={EMPTY} />);
    expect(screen.queryByRole("link")).toBeNull();
    unmount();
    render(<Combobox name="truck_id" label="Truck" value={null} options={[]} empty={{ text: "No trucks to choose from." }} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(input()).not.toHaveAttribute("aria-describedby");
  });

  it("the popup still says the whole sentence, as before", () => {
    render(<Combobox name="customer_id" label="Customer" value={null} search={async () => []} empty={EMPTY} />);
    fireEvent.click(input());
    expect(popup()).toHaveTextContent("No customers yet. Add one under Customers. Your entries here are not kept.");
  });
});

describe("Combobox, groups and refine options (0044)", () => {
  const ROWS: ComboOption[] = [
    { value: "p1", label: "Dock 9" },
    { value: "apple:/v1/search?q=a", label: "1200 W Lake St", group: "Addresses from Apple Maps" },
    { value: "apple-area:Chicago, IL", label: "Chicago, IL", group: "Addresses from Apple Maps", refine: true },
  ];

  it("shows a group heading once, before the group's first option", async () => {
    vi.useFakeTimers();
    render(<Combobox name="p" label="Place" value={null} search={async () => ROWS} />);
    type("lake");
    await act(async () => vi.advanceTimersByTime(500));
    expect(screen.getAllByText("Addresses from Apple Maps")).toHaveLength(1);
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("choosing a refine option searches its text again and does not change the value", async () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const search = vi.fn(async () => ROWS);
    render(<Combobox name="p" label="Place" value={null} search={search} onChange={onChange} />);
    type("chic");
    await act(async () => vi.advanceTimersByTime(500));
    fireEvent.click(screen.getByRole("option", { name: /Chicago, IL/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toHaveValue("Chicago, IL ");
    await act(async () => vi.advanceTimersByTime(500));
    expect(search).toHaveBeenLastCalledWith("Chicago, IL");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("a long saved list does not push the grouped suggestions out", async () => {
    vi.useFakeTimers();
    const many = Array.from({ length: 25 }, (_, i) => ({ value: `p${i}`, label: `Dock ${i}` }));
    render(<Combobox name="p" label="Place" value={null} search={async () => [...many, ROWS[1]]} />);
    type("dock");
    await act(async () => vi.advanceTimersByTime(500));
    expect(screen.getByRole("option", { name: /1200 W Lake St/ })).toBeInTheDocument();
  });
});
