import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useActionState, useState } from "react";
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

  it("closes on Esc and restores the value text on a second Esc", () => {
    render(<Combobox name="truck_id" label="Truck" value={UNITS[0]} options={UNITS} />);
    expect(input().value).toBe("1041");
    type("10");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input().value).toBe("10");
    key("Escape");
    expect(input().value).toBe("1041");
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
    key("Escape"); // restores the text
    expect(outer).not.toHaveBeenCalled();
    const third = fireEvent.keyDown(input(), { key: "Escape" });
    expect(third).toBe(true);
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

  it("Enter with the list open and nothing active closes the list without submitting", () => {
    render(<Combobox name="truck_id" label="Truck" value={null} options={UNITS} />);
    type("104");
    expect(fireEvent.keyDown(input(), { key: "Enter" })).toBe(false);
    expect(screen.queryByRole("listbox")).toBeNull();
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
