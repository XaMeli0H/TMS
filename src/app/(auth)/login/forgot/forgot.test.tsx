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

import { ActionError } from "@/lib/actions/action-error";
import { requestPasswordReset, signIn } from "@/lib/actions/auth";
import { LoginForm } from "../login-form";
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
      const { unmount } = render(<ForgotForm captchaSiteKey={null} />);
      await submit(email);
      expect(screen.getByRole("status")).toHaveTextContent(FORGOT_SENT_TEXT);
      expect(screen.queryByRole("button", { name: "Send link" })).toBeNull();
      unmount();
    }
  });

  it("a malformed address: the reason under the field, and what was typed stays", async () => {
    vi.mocked(requestPasswordReset).mockResolvedValueOnce({ status: "invalid", error: "Enter a valid email." });
    render(<ForgotForm captchaSiteKey={null} />);
    await submit("dana@");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email.");
    expect(screen.getByLabelText("Email")).toHaveValue("dana@");
  });

  it("email switched off meanwhile: the administrator line", async () => {
    vi.mocked(requestPasswordReset).mockResolvedValueOnce(FORGOT_UNAVAILABLE);
    render(<ForgotForm captchaSiteKey={null} />);
    await submit("dana@example.com");
    expect(screen.getByText(FORGOT_ADMIN_TEXT)).toBeInTheDocument();
  });
});

/** Cloudflare's script, as the widget sees it: render() keeps the options, so a test can play the visitor's check. */
function fakeTurnstile() {
  const rendered: { el: HTMLElement; options: { sitekey: string; theme: string; size: string; callback: (t: string) => void; "error-callback": (c: string) => void } }[] = [];
  const reset = vi.fn();
  const remove = vi.fn();
  window.turnstile = {
    render: (el, options) => {
      rendered.push({ el, options });
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = "cf-turnstile-response";
      el.appendChild(input);
      return `w${rendered.length}`;
    },
    reset,
    remove,
  };
  const pass = (token: string) =>
    act(() => {
      const last = rendered.at(-1)!;
      (last.el.querySelector("input") as HTMLInputElement).value = token;
      last.options.callback(token);
    });
  return { rendered, reset, remove, pass };
}

describe("the security check (Turnstile)", () => {
  afterEach(() => {
    delete window.turnstile;
    delete document.documentElement.dataset.theme;
  });

  it("off: no widget and no script", async () => {
    render(<ForgotForm captchaSiteKey={null} />);
    expect(screen.queryByTestId("captcha")).toBeNull();
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Send link" })).not.toHaveAttribute("aria-disabled");
  });

  it("on: Send link explains and submits nothing until the check passes; then the token goes with the form", async () => {
    const t = fakeTurnstile();
    document.documentElement.dataset.theme = "dark";
    vi.mocked(requestPasswordReset).mockResolvedValueOnce(FORGOT_SENT);
    render(<ForgotForm captchaSiteKey="site-key" />);
    await act(async () => {});
    expect(t.rendered[0].options).toMatchObject({ sitekey: "site-key", theme: "dark" });
    const button = screen.getByRole("button", { name: "Send link" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Finish the security check above to continue.");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dana@example.com" } });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(requestPasswordReset).not.toHaveBeenCalled();

    await t.pass("token-1");
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAccessibleDescription();
    await submit("dana@example.com");
    expect((vi.mocked(requestPasswordReset).mock.calls[0][1] as FormData).get("cf-turnstile-response")).toBe("token-1");
  });

  it("a narrow screen gets the compact widget; the app's theme unset follows the system", async () => {
    const t = fakeTurnstile();
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(280);
    render(<ForgotForm captchaSiteKey="site-key" />);
    await act(async () => {});
    expect(t.rendered[0].options).toMatchObject({ size: "compact", theme: "auto" });
    width.mockRestore();
  });

  it("a refused check: the message above the field, the address kept, and a new token is asked for", async () => {
    const t = fakeTurnstile();
    vi.mocked(requestPasswordReset).mockRejectedValueOnce(new ActionError("captcha_failed"));
    render(<ForgotForm captchaSiteKey="site-key" />);
    await act(async () => {});
    await t.pass("token-1");
    await submit("dana@example.com");
    expect(screen.getByRole("alert")).toHaveTextContent("The security check did not pass. Complete it and try again.");
    expect(screen.getByLabelText("Email")).toHaveValue("dana@example.com");
    expect(t.reset).toHaveBeenCalledWith("w1");
    expect(screen.getByRole("button", { name: "Send link" })).toHaveAttribute("aria-disabled", "true");
  });

  it("the script cannot load: the button says so", async () => {
    const t = fakeTurnstile();
    render(<ForgotForm captchaSiteKey="site-key" />);
    await act(async () => {});
    act(() => {
      t.rendered[0].options["error-callback"]("300030");
    });
    expect(screen.getByRole("button", { name: "Send link" })).toHaveAccessibleDescription("The security check could not load. Reload the page and try again.");
  });

  it("sign-in: a refused check is the form's message, the email stays, and the widget asks again", async () => {
    const t = fakeTurnstile();
    vi.mocked(signIn).mockRejectedValueOnce(new ActionError("captcha_failed"));
    render(<LoginForm next="/" captchaSiteKey="site-key" />);
    await act(async () => {});
    await t.pass("token-1");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dana@example.com" } });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("The security check did not pass. Complete it and try again.");
    expect(screen.getByLabelText("Email")).toHaveValue("dana@example.com");
    expect(t.reset).toHaveBeenCalledWith("w1");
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
