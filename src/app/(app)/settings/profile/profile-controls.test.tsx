import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/shell", () => ({ updateProfile: vi.fn(), setTheme: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { updateProfile } from "@/lib/actions/shell";
import { ProfileForm } from "./profile-controls";

describe("ProfileForm", () => {
  it("shows the new name when the server re-renders it with new props", () => {
    const { rerender } = render(<ProfileForm fullName="Bob" email="b@example.com" />);
    expect(screen.getByLabelText("Full name")).toHaveValue("Bob");
    rerender(<ProfileForm fullName="Bob Carter" email="b@example.com" />);
    expect(screen.getByLabelText("Full name")).toHaveValue("Bob Carter");
  });

  async function saveAs(name: string) {
    render(<ProfileForm fullName="Bob" email="b@example.com" />);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: name } });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    });
  }

  it("B1: a signed-out save shows the sentence and keeps the typed name", async () => {
    vi.mocked(updateProfile).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "unauthenticated" }));
    await saveAs("Robert Carter");
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in again.");
    expect(screen.getByLabelText("Full name")).toHaveValue("Robert Carter");
  });

  it("a refused name keeps what was typed", async () => {
    vi.mocked(updateProfile).mockResolvedValueOnce({ error: "We could not save your name. Try again." });
    await saveAs("Robert Carter");
    expect(screen.getByRole("alert")).toHaveTextContent("We could not save your name. Try again.");
    expect(screen.getByLabelText("Full name")).toHaveValue("Robert Carter");
  });
});
