import { TelematicsError, errorCodeOf } from "./errors";

describe("TelematicsError", () => {
  it("carries the kind as its message and the optional retry and status", () => {
    expect(new TelematicsError("rate_limited", { retryAfterSec: 0.40235 })).toMatchObject({
      kind: "rate_limited",
      retryAfterSec: 0.40235,
      message: "rate_limited",
    });
    expect(new TelematicsError("auth", { status: 401 })).toMatchObject({ kind: "auth", status: 401, retryAfterSec: null });
  });

  it("defaults retry and status to null and is an Error", () => {
    const e = new TelematicsError("unavailable");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("TelematicsError");
    expect(e.retryAfterSec).toBeNull();
    expect(e.status).toBeNull();
  });
});

describe("errorCodeOf", () => {
  it("maps a TelematicsError to its kind and anything else to internal", () => {
    expect(errorCodeOf(new TypeError("fetch failed"))).toBe("internal");
    expect(errorCodeOf(new TelematicsError("licence"))).toBe("licence");
    expect(errorCodeOf(new TelematicsError("bad_response", { status: 500 }))).toBe("bad_response");
    expect(errorCodeOf(new Error("auth"))).toBe("internal");
    expect(errorCodeOf("auth")).toBe("internal");
    expect(errorCodeOf(null)).toBe("internal");
  });
});
