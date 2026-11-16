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

  // ── Fix wave C-5 ──
  it("switching the provider away from Samsara closes the remove-token prompt", () => {
    render(<ConnectionForm {...base} hasToken />);
    fireEvent.click(screen.getByRole("button", { name: "Remove saved token" }));
    expect(screen.getByText(/^Remove the saved token\?/)).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "simulator" } });
    expect(screen.queryByText(/^Remove the saved token\?/)).toBeNull();
  });

  it("shows the server's refusal to turn Samsara on without a token under the token field", async () => {
    save.mockResolvedValue({ fieldErrors: { token: "telematics_token_required" }, values: { provider: "samsara", region: "us" } });
    const { container } = render(<ConnectionForm {...base} hasToken={false} />);
    await act(async () => {
      fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    });
    expect(await screen.findByText("Paste a Samsara API token to turn Samsara on.")).toBeTruthy();
  });

  // ── Stream P, P-3 ──
  it("the remove-token prompt says Samsara will be turned off", () => {
    render(<ConnectionForm {...base} hasToken />);
    fireEvent.click(screen.getByRole("button", { name: "Remove saved token" }));
    expect(screen.getByText("Remove the saved token? Samsara will be turned off until a new one is pasted.")).toBeTruthy();
  });

  it("after the token is removed the page's Enabled (now off) reaches the checkbox", () => {
    const { rerender } = render(<ConnectionForm {...base} hasToken />);
    expect((screen.getByRole("checkbox", { name: "Enabled" }) as HTMLInputElement).checked).toBe(true);
    rerender(<ConnectionForm {...base} isEnabled={false} version="samsara|https://api.samsara.com|off" hasToken={false} />);
    expect((screen.getByRole("checkbox", { name: "Enabled" }) as HTMLInputElement).checked).toBe(false);
  });

  // Fix round 1, ruling 3: only a saved Samsara connection is turned off by the removal.
  it("for a saved simulator connection the remove-token prompt does not speak of turning Samsara off", () => {
    render(<ConnectionForm {...base} provider="simulator" version="simulator||on" hasToken />);
    fireEvent.click(screen.getByRole("button", { name: "Remove saved token" }));
    expect(screen.getByText("Remove the saved token?")).toBeTruthy();
    expect(screen.queryByText(/turned off/)).toBeNull();
  });

  describe("Add new vehicles automatically", () => {
    const LABEL = "Add new vehicles automatically";
    const HINT = "New vehicles from the provider become trucks within about 15 minutes. Vehicles removed there stay here.";

    it("is off by default, with its one hint line, and is posted with the rest of the form", async () => {
      save.mockReset();
      save.mockResolvedValue({ saved: { id: "c1", updatedAt: "x" } });
      const { container } = render(<ConnectionForm {...base} hasToken />);
      const box = screen.getByRole("checkbox", { name: LABEL }) as HTMLInputElement;
      expect(box.checked).toBe(false);
      expect(screen.getByText(HINT)).toBeTruthy();
      fireEvent.click(box);
      await act(async () => {
        fireEvent.submit(container.querySelector("form") as HTMLFormElement);
      });
      expect((save.mock.calls[0][1] as FormData).get("auto_import")).toBe("on");
    });

    it("shows the saved value and the last check's status line", () => {
      render(<ConnectionForm {...base} hasToken autoImport autoImportStatus={{ tone: "ok", text: "Last check 3:05 PM · 2 trucks added" }} />);
      expect((screen.getByRole("checkbox", { name: LABEL }) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByTestId("auto-import-status").textContent).toBe("Last check 3:05 PM · 2 trucks added");
    });

    it("is not offered to a member who can only view; the status line still says it is on", () => {
      render(<ConnectionForm {...base} canEdit={false} hasToken autoImport autoImportStatus={{ tone: "bad", text: "Last check 3:05 PM failed: x" }} />);
      expect(screen.queryByRole("checkbox", { name: LABEL })).toBeNull();
      expect(screen.queryByText(HINT)).toBeNull();
      expect(screen.getByTestId("auto-import-status").textContent).toBe("New vehicles are added automatically. Last check 3:05 PM failed: x");
    });

    it("is not offered for the simulator (its vehicles are the room's own trucks)", () => {
      render(<ConnectionForm {...base} provider="simulator" hasToken={false} />);
      expect(screen.queryByRole("checkbox", { name: LABEL })).toBeNull();
    });
  });
});
