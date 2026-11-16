// /login/forgot: with email set up, one field and "Send link", and the same
// neutral screen for every address; without it, only the line that an
// administrator resets access (nothing can be sent). The sign-in page links here.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FORGOT_ADMIN_TEXT, FORGOT_SENT, FORGOT_SENT_TEXT, FORGOT_UNAVAILABLE } from "@/lib/auth/forgot";

const configured = vi.fn(() => true);
vi.mock("@/lib/email/send", () => ({ emailConfigured: () => configured() }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("@/lib/actions/auth", () => ({ requestPasswordReset: vi.fn(), signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => null }));

import { requestPasswordReset } from "@/lib/actions/auth";
import LoginPage from "../page";
import { ForgotForm } from "./forgot-form";
import ForgotPasswordPage from "./page";

async function submit(email: string) {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: "Send link" }).closest("form")!);
  });
}

beforeEach(() => {
  configured.mockReset().mockReturnValue(true);
  vi.mocked(requestPasswordReset).mockReset();
});

describe("ForgotPasswordPage", () => {
  it("email set up: one field and Send link", async () => {
    render(await ForgotPasswordPage());
    expect(screen.getByRole("heading", { level: 1, name: "Forgot password" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send link" })).toBeInTheDocument();
    expect(screen.queryByText(FORGOT_ADMIN_TEXT)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });

  it("email not set up: an administrator resets access; no form", async () => {
    configured.mockReturnValue(false);
    render(await ForgotPasswordPage());
    expect(screen.getByText(FORGOT_ADMIN_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send link" })).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
  });
});

describe("ForgotForm", () => {
  it("the neutral screen after sending, for any address", async () => {
    for (const email of ["dana@example.com", "nobody@example.com"]) {
      vi.mocked(requestPasswordReset).mockResolvedValueOnce(FORGOT_SENT);
      const { unmount } = render(<ForgotForm />);
      await submit(email);
      expect(screen.getByRole("status")).toHaveTextContent(FORGOT_SENT_TEXT);
      expect(screen.queryByRole("button", { name: "Send link" })).toBeNull();
      unmount();
    }
  });

  it("a malformed address: the reason under the field, and what was typed stays", async () => {
    vi.mocked(requestPasswordReset).mockResolvedValueOnce({ status: "invalid", error: "Enter a valid email." });
    render(<ForgotForm />);
    await submit("dana@");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email.");
    expect(screen.getByLabelText("Email")).toHaveValue("dana@");
  });

  it("email switched off meanwhile: the administrator line", async () => {
    vi.mocked(requestPasswordReset).mockResolvedValueOnce(FORGOT_UNAVAILABLE);
    render(<ForgotForm />);
    await submit("dana@example.com");
    expect(screen.getByText(FORGOT_ADMIN_TEXT)).toBeInTheDocument();
  });
});

describe("the sign-in page", () => {
  it("links to Forgot password after the form, so the keyboard order is email, password, Sign in", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({}) }));
    const link = screen.getByRole("link", { name: "Forgot password?" });
    expect(link).toHaveAttribute("href", "/login/forgot");
    const button = screen.getByRole("button", { name: "Sign in" });
    expect(button.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("explains a self-service link that expired", async () => {
    render(await LoginPage({ searchParams: Promise.resolve({ error: "reset_invalid" }) }));
    expect(screen.getByRole("alert")).toHaveTextContent("This link is invalid or has expired. Ask for a new one with Forgot password.");
  });
});
