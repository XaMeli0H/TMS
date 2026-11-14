import { render, screen } from "@testing-library/react";
import { Field } from "./field";
import { Input } from "./input";

describe("Field", () => {
  it("points the label at the resolved control id", () => {
    render(
      <Field label="Own id" name="x">
        <Input name="x" id="custom" />
      </Field>,
    );
    expect(screen.getByLabelText("Own id")).toHaveAttribute("id", "custom");
  });
  it("renders the label without htmlFor for a non-element child", () => {
    render(
      <Field label="Group" name="g">
        {["a", "b"]}
      </Field>,
    );
    expect(screen.getByText("Group")).not.toHaveAttribute("for");
  });
});
