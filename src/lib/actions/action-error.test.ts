// The error code of a server action must reach the production client.
//
// Next replaces `message` of any error thrown from a server action in a
// production build, but forwards `digest` unchanged. ActionError puts its code
// there; errorCode reads it back. Ported from the KEPwise guard test.
import { readFileSync } from "node:fs";
import { ActionError, errorCode } from "./action-error";
import { errorMessage } from "@/lib/errors/messages";

const STRIPPED_OLD = "The specific message is omitted in production builds to avoid leaking sensitive details.";

describe("ActionError and errorCode", () => {
  it("carries the code in code, message and digest", () => {
    const e = new ActionError("forbidden");
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("forbidden");
    expect(e.message).toBe("forbidden");
    expect((e as unknown as { digest: string }).digest).toBe("forbidden");
    expect(errorCode(e)).toBe("forbidden");
  });

  it("reads the digest after production stripped the message", () => {
    const prod = Object.assign(new Error(STRIPPED_OLD), { digest: "stale_record" });
    expect(errorCode(prod)).toBe("stale_record");
  });

  it("ignores Next's own digests and plain error hashes", () => {
    expect(errorCode(Object.assign(new Error(STRIPPED_OLD), { digest: "2894384223" }))).toBe("unknown");
    expect(errorCode(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }))).toBe("unknown");
    expect(errorCode(Object.assign(new Error("Dynamic server usage: cookies"), { digest: "DYNAMIC_SERVER_USAGE" }))).toBe("unknown");
  });

  it("uses a code-shaped message in development, never raw database text", () => {
    expect(errorCode(new Error("not_found"))).toBe("not_found");
    expect(errorCode(new Error('duplicate key value violates unique constraint "x"'))).toBe("unknown");
    expect(errorCode("forbidden")).toBe("unknown");
    expect(errorCode(null)).toBe("unknown");
  });

  it("recognises the stripped text of the React build in node_modules", () => {
    // If a Next upgrade changes how the browser build erases messages, this
    // test says so here instead of a user seeing a raw string in production.
    const bundle = readFileSync(
      "node_modules/next/dist/compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-client.browser.production.js",
      "utf8",
    );
    const m = /function resolveErrorProd\(\) \{\s*var error = Error\(([^;]+)\);/.exec(bundle);
    expect(m, "resolveErrorProd() not found; check errorCode against the new React build").not.toBeNull();
    const arg = m![1].trim();
    const num = /^formatProdErrorMessage\((\d+)\)$/.exec(arg);
    const literal = /^"([^"]+)"$/.exec(arg);
    expect(num ?? literal, `unknown shape of the stripped message: ${arg}`).not.toBeNull();
    const message = num
      ? `Minified React error #${num[1]}; visit https://react.dev/errors/${num[1]} for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`
      : literal![1];
    expect(errorCode(Object.assign(new Error(message), { digest: "2894384223" }))).toBe("unknown");
    expect(errorCode(Object.assign(new Error(message), { digest: "conflict" }))).toBe("conflict");
  });
});

describe("errorMessage", () => {
  const REQUIRED = [
    "unauthenticated",
    "session_unavailable",
    "forbidden",
    "no_room",
    "not_found",
    "invalid_input",
    "stale_record",
    "conflict",
    "audit_failed",
    "last_owner",
    "grant_ceiling",
    "self_demote",
  ];

  it("has an English sentence for every platform code", () => {
    for (const code of REQUIRED) {
      const text = errorMessage(code);
      expect(text, code).not.toBe("Something went wrong. Try again.");
      expect(text, code).toMatch(/^[A-Z].*\.$/);
      expect(text, code).not.toContain("!");
    }
  });

  it("unknown code falls back to the generic sentence", () => {
    expect(errorMessage("no_such_code")).toBe("Something went wrong. Try again.");
    expect(errorMessage("toString")).toBe("Something went wrong. Try again.");
  });
});
