import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from "@supabase/supabase-js";
import { isAuthOutage } from "./auth-outage";

describe("isAuthOutage", () => {
  it("network failure (status 0) and 5xx are an outage", () => {
    expect(isAuthOutage(new AuthRetryableFetchError("fetch failed", 0))).toBe(true);
    expect(isAuthOutage(new AuthRetryableFetchError("bad gateway", 502))).toBe(true);
    expect(isAuthOutage(new AuthApiError("internal", 500, undefined))).toBe(true);
    expect(isAuthOutage(new AuthUnknownError("weird", new Error("x")))).toBe(true);
  });

  it("no session or a rejected token is not an outage", () => {
    expect(isAuthOutage(null)).toBe(false);
    expect(isAuthOutage(new AuthSessionMissingError())).toBe(false);
    expect(isAuthOutage(new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"))).toBe(false);
    expect(isAuthOutage(new AuthApiError("User not found", 403, "user_not_found"))).toBe(false);
  });
});
