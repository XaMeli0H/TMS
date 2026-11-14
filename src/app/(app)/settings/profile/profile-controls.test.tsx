import { render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/shell", () => ({ updateProfile: vi.fn(), setTheme: vi.fn() }));

import { ProfileForm } from "./profile-controls";

describe("ProfileForm", () => {
  it("shows the new name when the server re-renders it with new props", () => {
    const { rerender } = render(<ProfileForm fullName="Bob" email="b@example.com" />);
    expect(screen.getByLabelText("Full name")).toHaveValue("Bob");
    rerender(<ProfileForm fullName="Bob Carter" email="b@example.com" />);
    expect(screen.getByLabelText("Full name")).toHaveValue("Bob Carter");
  });
});
