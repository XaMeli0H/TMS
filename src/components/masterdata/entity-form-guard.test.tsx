import { fireEvent, render, screen } from "@testing-library/react";
import type { FormState } from "@/lib/masterdata/form";
import { EntityForm, formHelpers } from "./entity-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
beforeEach(() => push.mockClear());

const action = async (): Promise<FormState> => ({});

describe("EntityForm's opt-ins for the load form (fix wave E-1, E-4)", () => {
  it("its Cancel button asks before a changed form is thrown away", () => {
    render(
      <EntityForm action={action} title="Thing" closeHref="/things" returnTo="/things" confirmDiscard="Discard your changes?">
        {() => <input aria-label="Name" name="name" defaultValue="x" />}
      </EntityForm>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "y" } });
    expect(fireEvent.click(screen.getByRole("link", { name: "Cancel" }))).toBe(false);
    expect(screen.getByRole("alertdialog", { name: "Discard your changes?" })).toBeInTheDocument();
  });

  it("opens with focus in the first field when asked to", () => {
    render(
      <EntityForm action={action} title="Thing" closeHref="/things" returnTo="/things" focusFirstField>
        {() => <input aria-label="Name" name="name" defaultValue="x" />}
      </EntityForm>,
    );
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("asks nothing by default", () => {
    render(
      <EntityForm action={action} title="Thing" closeHref="/things" returnTo="/things">
        {() => <input aria-label="Name" name="name" defaultValue="x" />}
      </EntityForm>,
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "y" } });
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(push).toHaveBeenCalledWith("/things");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("formHelpers with the form's rules (fix wave E-6)", () => {
  const state: FormState = { fieldErrors: { year: "out_of_range", odometer_mi: "invalid", vin: "invalid", name: "required" } };
  const rules = { year: { kind: "int", min: 1980, max: 2027 }, odometer_mi: { kind: "decimal", min: 0, max: 9_999_999, scale: 1 }, vin: { kind: "vin" } } as const;

  it("says what a number field expects", () => {
    const f = formHelpers(state, null, rules);
    expect(f.error("year")).toBe("Enter a value from 1980 to 2027.");
    expect(f.error("odometer_mi")).toBe("Enter a number.");
    expect(f.error("vin")).toBe("Check this value.");
    expect(f.error("name")).toBe("Required.");
  });

  it("keeps the code's sentence without rules", () => {
    expect(formHelpers(state, null).error("year")).toBe("Out of range.");
  });
});

describe("formHelpers, fix round 1 ruling 2", () => {
  it("reads the posted text: a fraction in a whole-number field asks for a whole number", () => {
    const rules = { length_ft: { kind: "int", min: 10, max: 60 } } as const;
    expect(formHelpers({ fieldErrors: { length_ft: "invalid" }, values: { length_ft: "53.5" } }, null, rules).error("length_ft")).toBe("Enter a whole number.");
    expect(formHelpers({ fieldErrors: { length_ft: "invalid" }, values: { length_ft: "fifty" } }, null, rules).error("length_ft")).toBe("Enter a number.");
  });
});
