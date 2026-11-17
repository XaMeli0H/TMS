// @vitest-environment node
// The Resend sender against a mocked fetch: only api.resend.com, the key in the
// Authorization header, the documented body; every failure is a typed answer,
// never a throw and never a pretended success; logs carry no key, address or link.
import { emailConfigured, RESEND_URL, sendEmail, type EmailMessage } from "./send";

const KEY = "re_test_SECRET_key_123";
const LINK = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";
const TO = "dana.price@example.com";
const env = { RESEND_API_KEY: KEY, EMAIL_FROM: "TMS <noreply@tms.example>" };
const msg: EmailMessage = { to: TO, subject: "Ann invited you to join Demo Freight on TMS", text: `Set your password: ${LINK}`, html: `<a href="${LINK}">Set your password</a>` };

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const m of ["error", "warn", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

function expectCleanLogs() {
  const all = logs.join("\n");
  for (const secret of [KEY, TO, LINK, "token_hash"]) expect(all).not.toContain(secret);
}

describe("emailConfigured", () => {
  it("needs both variables, not blank", () => {
    expect(emailConfigured(env)).toBe(true);
    expect(emailConfigured({ RESEND_API_KEY: KEY })).toBe(false);
    expect(emailConfigured({ EMAIL_FROM: env.EMAIL_FROM })).toBe(false);
    expect(emailConfigured({ RESEND_API_KEY: " ", EMAIL_FROM: env.EMAIL_FROM })).toBe(false);
    expect(emailConfigured({})).toBe(false);
  });
});

describe("sendEmail", () => {
  it("not configured: calls nothing", async () => {
    const f = vi.fn<typeof fetch>();
    await expect(sendEmail(msg, { fetch: f, env: { RESEND_API_KEY: "", EMAIL_FROM: "" } })).resolves.toEqual({ sent: false, reason: "not_configured" });
    await expect(sendEmail(msg, { fetch: f, env: { EMAIL_FROM: env.EMAIL_FROM } })).resolves.toEqual({ sent: false, reason: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("posts the message to api.resend.com only, with the key as a bearer token", async () => {
    const f = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 }));
    await expect(sendEmail(msg, { fetch: f, env })).resolves.toEqual({ sent: true });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(RESEND_URL);
    expect(new URL(String(url)).host).toBe("api.resend.com");
    expect(new URL(String(url)).protocol).toBe("https:");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({ from: env.EMAIL_FROM, to: [TO], subject: msg.subject, html: msg.html, text: msg.text });
    expectCleanLogs();
  });

  it.each([400, 401, 403, 422])("a %i is refused", async (status) => {
    const f = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ message: `bad ${TO}` }), { status }));
    await expect(sendEmail(msg, { fetch: f, env })).resolves.toEqual({ sent: false, reason: "refused" });
    expect(logs.join("\n")).toContain(String(status));
    expectCleanLogs();
  });

  it.each([429, 500, 502, 503])("a %i is unavailable", async (status) => {
    const f = vi.fn<typeof fetch>(async () => new Response("oops", { status }));
    await expect(sendEmail(msg, { fetch: f, env })).resolves.toEqual({ sent: false, reason: "unavailable" });
    expectCleanLogs();
  });

  it("a timeout is unavailable", async () => {
    // A fetch that never answers on its own: only the abort signal ends it.
    const f = vi.fn<typeof fetch>(
      (_u, init) =>
        new Promise((_ok, bad) => {
          init?.signal?.addEventListener("abort", () => bad(init.signal!.reason));
        }),
    );
    await expect(sendEmail(msg, { fetch: f, env, timeoutMs: 20 })).resolves.toEqual({ sent: false, reason: "unavailable" });
    expect(logs.join("\n")).toContain("TimeoutError");
    expectCleanLogs();
  });

  it("a network error is unavailable", async () => {
    const f = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`fetch failed for ${TO} with ${KEY}`);
    });
    await expect(sendEmail(msg, { fetch: f, env })).resolves.toEqual({ sent: false, reason: "unavailable" });
    expectCleanLogs();
  });
});
