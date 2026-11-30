import { render, screen } from "@testing-library/react";

const status = vi.hoisted(() => ({ pending: true }));
vi.mock("react-dom", async (orig) => ({ ...(await orig<typeof import("react-dom")>()), useFormStatus: () => ({ pending: status.pending }) }));

import { SubmitButton } from "./submit-button";

describe("SubmitButton pending label", () => {
  it("says Saving by default", () => {
    render(<SubmitButton>Save</SubmitButton>);
    expect(screen.getByRole("status", { name: "Saving" })).toBeTruthy();
  });

  it("says the given label", () => {
    render(<SubmitButton pendingLabel="Changing">Change status</SubmitButton>);
    expect(screen.getByRole("status", { name: "Changing" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Saving" })).toBeNull();
  });
});
