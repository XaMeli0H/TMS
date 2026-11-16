import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/shell", () => ({ updateProfile: vi.fn(), setTheme: vi.fn(), setTimezone: vi.fn(async () => undefined) }));
vi.mock("@/lib/actions/auth", () => ({ changePassword: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { changePassword } from "@/lib/actions/auth";
import { setTimezone, updateProfile } from "@/lib/actions/shell";
import { timezoneMenuModel } from "@/lib/shell/timezone";
import { PasswordForm, ProfileForm, TimezonePicker } from "./profile-controls";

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

  it("ACC-7: editing the name after a refusal drops the message and keeps the typed name", async () => {
    vi.mocked(updateProfile).mockResolvedValueOnce({ error: "We could not save your name. Try again." });
    await saveAs("Robert Carter");
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Robert Carter Jr" } });
    expect(screen.queryByText("We could not save your name. Try again.")).toBeNull();
    expect(screen.getByLabelText("Full name")).toHaveValue("Robert Carter Jr");
  });
});

describe("PasswordForm", () => {
  async function submit(current: string, next: string, confirm: string) {
    render(<PasswordForm email="b@example.com" />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: current } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: next } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: confirm } });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Change password" }).closest("form")!);
    });
  }

  it("asks the browser for the right autocomplete on each field", () => {
    render(<PasswordForm email="b@example.com" />);
    expect(screen.getByLabelText("Current password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByLabelText("New password")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute("autocomplete", "new-password");
  });

  it("posts the three fields and shows a wrong current password under that field", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ fieldErrors: { current: "The current password is not right." } });
    await submit("old-password-1", "new-password-2", "new-password-2");
    const posted = vi.mocked(changePassword).mock.calls.at(-1)![1];
    expect([posted.get("current_password"), posted.get("password"), posted.get("confirm")]).toEqual(["old-password-1", "new-password-2", "new-password-2"]);
    expect(screen.getByLabelText("Current password")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription("The current password is not right.");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a mismatch under the confirmation", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ fieldErrors: { confirm: "The passwords do not match." } });
    await submit("old-password-1", "new-password-2", "new-password-3");
    expect(screen.getByLabelText("Confirm new password")).toHaveAccessibleDescription("The passwords do not match.");
  });

  it("ACC-7: typing in any field drops the server's answer, so a try the browser blocks leaves no stale message", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ fieldErrors: { confirm: "The passwords do not match." } });
    await submit("old-password-1", "new-password-2", "new-password-3");
    expect(screen.getByText("The passwords do not match.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "short" } });
    expect(screen.queryByText("The passwords do not match.")).toBeNull();
    expect(screen.getByLabelText("Confirm new password")).not.toHaveAttribute("aria-invalid");
    // The next answer shows again.
    vi.mocked(changePassword).mockResolvedValueOnce({ error: "Sign out, sign in again, then change the password." });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Change password" }).closest("form")!);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Sign out, sign in again, then change the password.");
  });

  it("shows a too-short new password under the new field", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ fieldErrors: { password: "Use at least 10 characters." } });
    await submit("old-password-1", "short", "short");
    expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(/Use at least 10 characters\./);
  });

  it("a form-level refusal (session too old) shows as an alert", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ error: "Sign out, sign in again, then change the password." });
    await submit("old-password-1", "new-password-2", "new-password-2");
    expect(screen.getByRole("alert")).toHaveTextContent("Sign out, sign in again, then change the password.");
  });

  it("a signed-out submit shows the sentence instead of the error page", async () => {
    vi.mocked(changePassword).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "unauthenticated" }));
    await submit("old-password-1", "new-password-2", "new-password-2");
    expect(screen.getByRole("alert")).toHaveTextContent("Your session has ended. Sign in again.");
  });

  it("success says so and clears every field", async () => {
    vi.mocked(changePassword).mockResolvedValueOnce({ changed: true });
    await submit("old-password-1", "new-password-2", "new-password-2");
    expect(screen.getByRole("status")).toHaveTextContent("Password changed.");
    expect(screen.getByLabelText("Current password")).toHaveValue("");
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm new password")).toHaveValue("");
  });
});

describe("TimezonePicker", () => {
  const options = timezoneMenuModel(null, "America/Chicago", new Date("2026-11-16T12:00:00Z")).options;

  beforeEach(() => vi.mocked(setTimezone).mockReset().mockResolvedValue(undefined));

  it("offers 'Same as company (<zone>)' first and shows it without a personal zone", () => {
    render(<TimezonePicker value={null} options={options} />);
    const select = screen.getByLabelText("Time zone");
    expect(select).toHaveDisplayValue("Same as company (Central)");
    expect(screen.getAllByRole("option").map((o) => o.textContent)[0]).toBe("Same as company (Central)");
    expect(screen.getAllByRole("option")).toHaveLength(8);
  });

  it("saves a zone at once, and null for 'Same as company'", async () => {
    render(<TimezonePicker value={null} options={options} />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/Denver" } });
    });
    expect(setTimezone).toHaveBeenLastCalledWith("America/Denver");
    expect(screen.getByLabelText("Time zone")).toHaveDisplayValue("Mountain (MT)");
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "" } });
    });
    expect(setTimezone).toHaveBeenLastCalledWith(null);
  });

  it("a failed save puts the previous choice back and says why", async () => {
    vi.mocked(setTimezone).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "save_failed" }));
    render(<TimezonePicker value="America/New_York" options={options} />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "Pacific/Honolulu" } });
    });
    expect(screen.getByLabelText("Time zone")).toHaveDisplayValue("Eastern (ET)");
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
  });
});
