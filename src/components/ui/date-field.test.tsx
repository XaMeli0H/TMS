import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { RoomScope } from "@/components/shell/room-scope";
import { DateField } from "./date-field";

const text = () => screen.getByRole("textbox") as HTMLInputElement;
const hidden = (c: HTMLElement) => c.querySelector('input[type="date"]') as HTMLInputElement;
const type = (v: string) => fireEvent.change(text(), { target: { value: v } });

describe("DateField", () => {
  it("masks typed digits and sends ISO through the hidden input", () => {
    const { container } = render(<DateField name="hired_on" />);
    type("11032026");
    expect(text().value).toBe("11/03/2026");
    expect(hidden(container).value).toBe("2026-11-03");
    expect(hidden(container).name).toBe("hired_on");
    expect(text().name).toBe("");
    expect(text().placeholder).toBe("MM/DD/YYYY");
  });

  it("is as wide as a date, not a 20-character text box, so a wrapping label does not grow", () => {
    render(<DateField name="d" />);
    expect(text().size).toBe(10);
  });

  it("takes an ISO paste", () => {
    const { container } = render(<DateField name="d" />);
    type("2026-11-03");
    expect(text().value).toBe("11/03/2026");
    expect(hidden(container).value).toBe("2026-11-03");
  });

  it("labels the text input by name, like Input", () => {
    render(
      <>
        <label htmlFor="hired_on">Hired</label>
        <DateField name="hired_on" />
      </>,
    );
    expect(screen.getByLabelText("Hired")).toBe(text());
  });

  it("does not wipe the saved value while a date is half typed", () => {
    const onChange = vi.fn();
    const { container } = render(<DateField name="d" defaultValue="2026-01-05" onChange={onChange} />);
    expect(text().value).toBe("01/05/2026");
    type("11/0");
    expect(hidden(container).value).toBe("2026-01-05");
    expect(onChange).not.toHaveBeenCalled();
    type("11/03/2026");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].currentTarget ?? onChange.mock.calls[0][0].target).toBeTruthy();
  });

  it("gives onChange the hidden input, so its form can be submitted", () => {
    let form: HTMLFormElement | null = null;
    render(
      <form>
        <DateField name="d" onChange={(e) => (form = e.currentTarget.form)} />
      </form>,
    );
    type("11/03/2026");
    expect(form).toBeInstanceOf(HTMLFormElement);
  });

  it("follows a value changed from outside", () => {
    function Host() {
      const [v, setV] = useState("2026-01-05");
      return (
        <>
          <DateField name="d" value={v} onChange={(e) => setV(e.target.value)} />
          <button type="button" onClick={() => setV("2026-12-25")}>
            Set
          </button>
        </>
      );
    }
    render(<Host />);
    fireEvent.click(screen.getByText("Set"));
    expect(text().value).toBe("12/25/2026");
    type("12/26/2026");
    expect(text().value).toBe("12/26/2026");
  });

  it("keeps a half-typed date when the value moves on from outside", () => {
    const { rerender } = render(<DateField name="d" value="2026-01-05" onChange={() => {}} />);
    type("11/0");
    rerender(<DateField name="d" value="2026-01-06" onChange={() => {}} />);
    expect(text().value).toBe("11/0");
    fireEvent.blur(text());
    expect(text().value).toBe("01/06/2026");
  });

  it("shows the saved value again after a form reset", async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <form>
          <DateField name="d" defaultValue="2026-01-05" />
        </form>,
      );
      type("11/03/2026");
      act(() => container.querySelector("form")!.reset());
      act(() => vi.runAllTimers());
      expect(text().value).toBe("01/05/2026");
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores the previous text on blur with a half-typed date", () => {
    render(<DateField name="d" defaultValue="2026-01-05" />);
    type("11/0");
    fireEvent.blur(text());
    expect(text().value).toBe("01/05/2026");
  });

  it("marks an impossible date and one outside min/max invalid", () => {
    render(<DateField name="d" min="2026-01-01" max="2026-12-31" />);
    type("02/31/2026");
    expect(text().validationMessage).not.toBe("");
    type("12/31/2025");
    expect(text().validationMessage).toMatch(/01\/01\/2026/);
    expect(text().getAttribute("aria-invalid")).toBe("true");
    type("06/01/2026");
    expect(text().validationMessage).toBe("");
  });

  it("submits a form from onChange once the last digit is typed (grid filters)", () => {
    const submitted = vi.fn((e: Event) => e.preventDefault());
    const { container } = render(
      <form>
        <DateField name="d" onChange={(e) => e.currentTarget.form?.requestSubmit()} />
      </form>,
    );
    container.querySelector("form")!.addEventListener("submit", submitted);
    let typed = "";
    for (const c of "11302026") {
      typed += c;
      type(typed);
    }
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("blocks an empty required field", () => {
    const { container } = render(
      <form>
        <DateField name="d" required />
      </form>,
    );
    expect(container.querySelector("form")!.checkValidity()).toBe(false);
    type("06/01/2026");
    expect(container.querySelector("form")!.checkValidity()).toBe(true);
  });

  it("opens a Sunday-first calendar and picks a day", () => {
    const { container } = render(<DateField name="d" defaultValue="2026-11-03" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.getAllByRole("columnheader")[0].textContent).toBe("Su");
    fireEvent.click(screen.getByRole("gridcell", { name: "November 20, 2026" }));
    expect(hidden(container).value).toBe("2026-11-20");
    expect(text().value).toBe("11/20/2026");
    expect(screen.queryByRole("grid")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open calendar" }));
  });

  it("outlines today in the display zone of the session, not the browser's", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T05:00:00Z")); // Nov 30, 7 pm in Honolulu
    try {
      render(
        <RoomScope roomId="r" zone="Pacific/Honolulu">
          <DateField name="d" defaultValue="2026-11-03" />
        </RoomScope>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
      expect(screen.getByRole("gridcell", { name: "November 30, 2026" })).toHaveAttribute("aria-current", "date");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers Clear only when the field is optional", () => {
    const { container, rerender } = render(<DateField name="d" defaultValue="2026-11-03" />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(hidden(container).value).toBe("");
    expect(text().value).toBe("");
    rerender(<DateField name="d" defaultValue="2026-11-03" required />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("has no calendar button when disabled or read-only", () => {
    const { rerender } = render(<DateField name="d" disabled />);
    expect(screen.queryByRole("button", { name: "Open calendar" })).toBeNull();
    rerender(<DateField name="d" readOnly />);
    expect(screen.queryByRole("button", { name: "Open calendar" })).toBeNull();
  });
});
