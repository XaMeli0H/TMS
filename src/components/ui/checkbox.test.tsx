import { fireEvent, render, screen } from "@testing-library/react";
import { Checkbox } from "./checkbox";

describe("Checkbox", () => {
  it("keeps same-name checkboxes independent: clicking the second label toggles the second box", () => {
    render(
      <>
        <Checkbox name="equip" value="a" label="Liftgate" />
        <Checkbox name="equip" value="b" label="Pallet jack" />
      </>,
    );
    const [a, b] = screen.getAllByRole("checkbox") as HTMLInputElement[];
    fireEvent.click(screen.getByText("Pallet jack"));
    expect(b.checked).toBe(true);
    expect(a.checked).toBe(false);
  });
});
