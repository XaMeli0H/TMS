// The token field: a password input, autocomplete off, always rendered empty;
// only whether a token is saved reaches the page (yes, no or unknown); a
// failed save (bad region) shows the error and keeps the token out of the DOM.
import { act, fireEvent, render, screen } from "@testing-library/react";

const save = vi.fn();
vi.mock("@/lib/actions/telematics", () => ({
  saveTelematicsConnection: (...a: unknown[]) => save(...a),
  removeTelematicsToken: vi.fn(async () => ({})),
}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => undefined }));

import { ConnectionForm } from "./connection-form";

const base = { provider: "samsara" as const, region: "us" as const, isEnabled: true, version: "samsara|https://api.samsara.com|on", canEdit: true };

describe("ConnectionForm", () => {
  it("renders the token input empty, as a password field with autocomplete off", () => {
    const { container } = render(<ConnectionForm {...base} hasToken />);
    const input = container.querySelector<HTMLInputElement>('input[name="token"]');
    expect(input).not.toBeNull();
    expect(input?.type).toBe("password");
    expect(input?.getAttribute("autocomplete")).toBe("off");
    // Fix round 1, ruling 7: the common password managers are told to keep out.
    expect(input?.getAttribute("data-1p-ignore")).not.toBeNull();
    expect(input?.getAttribute("data-lpignore")).toBe("true");
    expect(input?.getAttribute("data-bwignore")).not.toBeNull();
    expect(input?.value).toBe("");
    expect(input?.hasAttribute("value") && input.getAttribute("value") !== "").toBe(false);
    expect(screen.getByText("A token is saved. Paste a new one to replace it.")).toBeTruthy();
    expect(screen.getByText("Use a read-only token from Samsara Settings → API tokens.")).toBeTruthy();
  });

  it("says when the token state is unknown, and when none is saved", () => {
    const { unmount } = render(<ConnectionForm {...base} hasToken={null} />);
    expect(screen.getByText("Could not check whether a token is saved.")).toBeTruthy();
    unmount();
    render(<ConnectionForm {...base} hasToken={false} />);
    expect(screen.getByText("No token is saved yet.")).toBeTruthy();
  });

  it("after a failed save the typed token is gone from the page", async () => {
    save.mockResolvedValue({ fieldErrors: { region: "invalid_region" }, values: { provider: "samsara", region: "mars" } });
    const { container } = render(<ConnectionForm {...base} hasToken={false} />);
    const input = container.querySelector<HTMLInputElement>('input[name="token"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: "tok-123" } });
    await act(async () => {
      fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    });
    expect(await screen.findByText("Choose a Samsara region.")).toBeTruthy();
    const posted = save.mock.calls[0][1] as FormData;
    expect(posted.get("token")).toBe("tok-123");
    expect(container.innerHTML).not.toContain("tok-123");
    expect((container.querySelector('input[name="token"]') as HTMLInputElement).value).toBe("");
  });

  it("shows a stored custom address as Custom, and nothing to save for a viewer", () => {
    render(<ConnectionForm {...base} region="custom" hasToken canEdit={false} />);
    expect(screen.getByRole("option", { name: "Custom" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: /token/i })).toBeNull();
  });
});
