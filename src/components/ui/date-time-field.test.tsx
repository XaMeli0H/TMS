import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { DateTimeField } from "./date-time-field";

const dateBox = () => screen.getByPlaceholderText("MM/DD/YYYY") as HTMLInputElement;
const timeBox = () => screen.getByPlaceholderText("h:mm AM") as HTMLInputElement;
const hidden = (c: HTMLElement) => c.querySelector('input[type="datetime-local"]') as HTMLInputElement;

describe("DateTimeField", () => {
  it("shows a value as a US date and a 12-hour time", () => {
    const { container } = render(<DateTimeField name="at_local" defaultValue="2026-11-13T21:30" />);
    expect(dateBox().value).toBe("11/13/2026");
    expect(timeBox().value).toBe("9:30 PM");
    expect(hidden(container).value).toBe("2026-11-13T21:30");
    expect(hidden(container).name).toBe("at_local");
  });

  it("reads a typed time and tidies it on blur", () => {
    const onChange = vi.fn();
    const { container } = render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" onChange={onChange} />);
    fireEvent.change(timeBox(), { target: { value: "6:0" } });
    expect(hidden(container).value).toBe("2026-11-13T21:30");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(timeBox(), { target: { value: "6:05a" } });
    expect(hidden(container).value).toBe("2026-11-13T06:05");
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.blur(timeBox());
    expect(timeBox().value).toBe("6:05 AM");
  });

  it("restores the time on blur when it is half typed", () => {
    render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" />);
    fireEvent.change(timeBox(), { target: { value: "6:0" } });
    fireEvent.blur(timeBox());
    expect(timeBox().value).toBe("9:30 PM");
  });

  it("changes the date and keeps the time", () => {
    const { container } = render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" />);
    fireEvent.change(dateBox(), { target: { value: "11/14/2026" } });
    expect(hidden(container).value).toBe("2026-11-14T21:30");
  });

  it("clears the whole value with the date", () => {
    const { container } = render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" />);
    fireEvent.change(dateBox(), { target: { value: "" } });
    expect(hidden(container).value).toBe("");
  });

  it("waits for both parts on an empty field", () => {
    const { container } = render(<DateTimeField name="at" />);
    fireEvent.change(dateBox(), { target: { value: "11/14/2026" } });
    expect(hidden(container).value).toBe("");
    fireEvent.change(timeBox(), { target: { value: "7 am" } });
    expect(hidden(container).value).toBe("2026-11-14T07:00");
  });

  it("passes an absent name through", () => {
    const { container } = render(<DateTimeField name={undefined} value="" onChange={() => {}} />);
    expect(hidden(container).hasAttribute("name")).toBe(false);
  });

  it("follows a controlled value", () => {
    function Host() {
      const [v, setV] = useState("2026-11-13T21:30");
      return (
        <>
          <DateTimeField name="at" value={v} onChange={(e) => setV(e.target.value)} />
          <button type="button" onClick={() => setV("2026-11-15T08:00")}>
            Set
          </button>
          <output>{v}</output>
        </>
      );
    }
    render(<Host />);
    fireEvent.change(timeBox(), { target: { value: "10:15 pm" } });
    expect(screen.getByRole("status").textContent).toBe("2026-11-13T22:15");
    fireEvent.click(screen.getByText("Set"));
    expect(dateBox().value).toBe("11/15/2026");
    expect(timeBox().value).toBe("8:00 AM");
  });

  it("keeps a half-typed time when the value moves on from outside (a clock tick)", () => {
    const { rerender } = render(<DateTimeField name="at" value="2026-11-13T21:30" onChange={() => {}} />);
    fireEvent.change(timeBox(), { target: { value: "6:0" } });
    rerender(<DateTimeField name="at" value="2026-11-13T21:31" onChange={() => {}} />);
    expect(timeBox().value).toBe("6:0");
    fireEvent.blur(timeBox());
    expect(timeBox().value).toBe("9:31 PM");
  });

  it("keeps a typed date when focus leaves an empty time", () => {
    render(<DateTimeField name="at" value="" onChange={() => {}} />);
    fireEvent.change(dateBox(), { target: { value: "12/01/2026" } });
    fireEvent.blur(timeBox());
    expect(dateBox().value).toBe("12/01/2026");
  });

  it("asks for a time when a date has none", () => {
    const { container } = render(
      <form>
        <DateTimeField name="at" />
      </form>,
    );
    expect(container.querySelector("form")!.checkValidity()).toBe(true);
    fireEvent.change(dateBox(), { target: { value: "12/01/2026" } });
    expect(container.querySelector("form")!.checkValidity()).toBe(false);
    expect(timeBox().validationMessage).toBe("Enter a time");
    fireEvent.change(timeBox(), { target: { value: "9 am" } });
    expect(container.querySelector("form")!.checkValidity()).toBe(true);
  });

  it("marks a time after max invalid", () => {
    render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" max="2026-11-13T22:00" />);
    fireEvent.change(timeBox(), { target: { value: "11 pm" } });
    expect(timeBox().validationMessage).not.toBe("");
    fireEvent.change(timeBox(), { target: { value: "9 pm" } });
    expect(timeBox().validationMessage).toBe("");
  });

  it("calls onBlur when focus leaves the time", () => {
    const onBlur = vi.fn();
    render(<DateTimeField name="at" defaultValue="2026-11-13T21:30" onBlur={onBlur} />);
    fireEvent.blur(timeBox());
    expect(onBlur).toHaveBeenCalled();
  });
});
