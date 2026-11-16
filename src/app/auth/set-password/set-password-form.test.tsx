import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/auth", () => ({ setInitialPassword: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }));

import { setInitialPassword } from "@/lib/actions/auth";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { SetPasswordForm } from "./set-password-form";

const ZONES = US_TIMEZONES.map((z) => ({ value: z.value, label: z.label }));

/** The browser's zone as Intl reports it. */
function browserIn(tz: string) {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...real.call(this), timeZone: tz };
  });
}

afterEach(() => vi.restoreAllMocks());

async function submit(password = "a-long-password", confirm = password) {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Repeat password"), { target: { value: confirm } });
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: "Set password" }).closest("form")!);
  });
}

describe("SetPasswordForm", () => {
  it("keeps the password fields and their rules, with 'Your time zone' below them", () => {
    browserIn("America/Chicago");
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" zones={ZONES} />);
    const password = screen.getByLabelText("New password");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("minLength", "10");
    expect(screen.getByLabelText("Repeat password")).toHaveAttribute("minLength", "10");
    const zone = screen.getByLabelText("Your time zone");
    expect(password.compareDocumentPosition(zone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(US_TIMEZONES.length);
  });

  it("preselects the browser's zone when it is one of the allowed zones", () => {
    browserIn("America/Denver");
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" zones={ZONES} />);
    expect(screen.getByLabelText("Your time zone")).toHaveValue("America/Denver");
  });

  it("preselects the room's zone when the browser's is not allowed", () => {
    browserIn("Europe/Berlin");
    render(<SetPasswordForm email="new@example.test" roomZone="America/New_York" zones={ZONES} />);
    expect(screen.getByLabelText("Your time zone")).toHaveValue("America/New_York");
  });

  it("keeps a zone the person already saved (a recovery link)", () => {
    browserIn("America/Denver");
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" saved="Pacific/Honolulu" zones={ZONES} />);
    expect(screen.getByLabelText("Your time zone")).toHaveValue("Pacific/Honolulu");
  });

  it("posts the chosen zone with the password in one submit", async () => {
    browserIn("America/Chicago");
    vi.mocked(setInitialPassword).mockResolvedValueOnce(undefined);
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" zones={ZONES} />);
    fireEvent.change(screen.getByLabelText("Your time zone"), { target: { value: "America/Los_Angeles" } });
    await submit();
    const form = vi.mocked(setInitialPassword).mock.calls[0][1];
    expect(form.get("password")).toBe("a-long-password");
    expect(form.get("confirm")).toBe("a-long-password");
    expect(form.get("timezone")).toBe("America/Los_Angeles");
  });

  it("shows a refused zone under its field, and the form's message as before", async () => {
    browserIn("America/Chicago");
    vi.mocked(setInitialPassword).mockResolvedValueOnce({ fieldErrors: { timezone: "Choose a time zone from the list." } });
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" zones={ZONES} />);
    await submit();
    expect(screen.getByText("Choose a time zone from the list.")).toBeInTheDocument();
    expect(screen.getByLabelText("Your time zone")).toHaveAttribute("aria-invalid", "true");

    vi.mocked(setInitialPassword).mockResolvedValueOnce({ error: "Passwords do not match." });
    await submit("a-long-password", "another-password");
    expect(screen.getByText("Passwords do not match.")).toBeInTheDocument();
  });

  it("a stale link (thrown code) becomes the form's message, not an error page", async () => {
    browserIn("America/Chicago");
    vi.mocked(setInitialPassword).mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "link_expired" }));
    render(<SetPasswordForm email="new@example.test" roomZone="America/Chicago" zones={ZONES} />);
    await submit();
    expect(screen.getAllByRole("alert").some((a) => a.textContent !== "")).toBe(true);
  });
});
