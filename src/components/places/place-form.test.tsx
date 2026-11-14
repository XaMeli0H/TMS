import { act, fireEvent, render, screen } from "@testing-library/react";
import type { FormState } from "@/lib/masterdata/form";
import { PlaceForm } from "./place-form";

const calls: { action: "save" | "find"; intent: FormDataEntryValue | null }[] = [];

vi.mock("@/lib/actions/places", () => ({
  savePlace: vi.fn(async (_prev: FormState, form: FormData) => {
    calls.push({ action: "save", intent: form.get("intent") });
    return {};
  }),
  findPlaceCoordinates: vi.fn(async (_prev: FormState, form: FormData) => {
    calls.push({ action: "find", intent: form.get("intent") });
    return {};
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  calls.length = 0;
});

/**
 * Enter in a text field, as the HTML spec defines implicit submission (jsdom does
 * not implement it): the form's default button, the first submit button among the
 * form's elements in tree order, is clicked.
 */
function pressEnterIn(input: HTMLInputElement) {
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
  const form = input.form!;
  const isSubmit = (e: Element) => (e instanceof HTMLButtonElement && e.type === "submit") || (e instanceof HTMLInputElement && (e.type === "submit" || e.type === "image"));
  const defaultButton = [...form.elements].find(isSubmit) as HTMLElement | undefined;
  if (defaultButton) fireEvent.click(defaultButton);
  else fireEvent.submit(form);
}

describe("PlaceForm with the geocoder on (fix round 1)", () => {
  it("Enter in a text field saves; only a click on Find coordinates looks the address up", async () => {
    render(<PlaceForm row={null} closeHref="/places" geocoder />);
    const name = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const form = name.form!;

    // The default button of the form is Save.
    const firstSubmit = [...form.elements].find((e) => e instanceof HTMLButtonElement && e.type === "submit");
    expect(firstSubmit?.textContent).toBe("Save");

    await act(async () => pressEnterIn(name));
    await act(async () => pressEnterIn(screen.getByRole("textbox", { name: "City" }) as HTMLInputElement));
    expect(calls).toEqual([
      { action: "save", intent: null },
      { action: "save", intent: null },
    ]);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Find coordinates" }));
    });
    expect(calls[2]).toEqual({ action: "find", intent: "find_coordinates" });
  });

  it("with the geocoder off there is no Find button and Enter saves", async () => {
    render(<PlaceForm row={null} closeHref="/places" geocoder={false} />);
    expect(screen.queryByRole("button", { name: "Find coordinates" })).toBeNull();
    await act(async () => pressEnterIn(screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement));
    expect(calls).toEqual([{ action: "save", intent: null }]);
  });

  it("latitude and longitude offer a minus sign; the radius hint has no thousands separator", () => {
    render(<PlaceForm row={null} closeHref="/places" geocoder={false} />);
    for (const name of ["Latitude", "Longitude"]) {
      const input = screen.getByRole("textbox", { name }) as HTMLInputElement;
      expect(input.inputMode).toBe("text");
    }
    expect(screen.getByText("Meters, 50 to 5000. Empty is 500.")).toBeTruthy();
  });
});
