import { devToolsEnabled, isPublicPath, isRefusedDriverPath } from "./public-paths";

describe("isPublicPath", () => {
  it("always allows login and auth on whole segments", () => {
    for (const env of ["production", "development", "test"]) {
      expect(isPublicPath("/login", env)).toBe(true);
      expect(isPublicPath("/auth/callback", env)).toBe(true);
      expect(isPublicPath("/loginx", env)).toBe(false);
      expect(isPublicPath("/loads", env)).toBe(false);
    }
  });
  it("allows /dev/ui outside production only", () => {
    expect(isPublicPath("/dev/ui", "development")).toBe(true);
    expect(isPublicPath("/dev/ui", "test")).toBe(true);
    expect(isPublicPath("/dev/ui", "production")).toBe(false);
  });
  it("never treats look-alikes of /dev as public", () => {
    for (const env of ["production", "development"]) {
      expect(isPublicPath("/developer", env)).toBe(false);
      expect(isPublicPath("/developer/ui", env)).toBe(false);
      expect(isPublicPath("/devx", env)).toBe(false);
      expect(isPublicPath("/loads/dev/ui", env)).toBe(false);
    }
  });
  it("fails closed: an undefined or unknown environment behaves like production", () => {
    expect(isPublicPath("/dev/ui", undefined)).toBe(false);
    expect(isPublicPath("/dev/ui", "staging")).toBe(false);
    expect(isPublicPath("/dev/ui", "Development")).toBe(false);
    expect(devToolsEnabled(undefined)).toBe(false);
    expect(devToolsEnabled("development")).toBe(true);
    expect(devToolsEnabled("test")).toBe(true);
  });
  it("handles a trailing slash and different case of the path", () => {
    expect(isPublicPath("/dev/", "development")).toBe(true);
    expect(isPublicPath("/dev/ui/", "development")).toBe(true);
    expect(isPublicPath("/DEV/ui", "development")).toBe(false);
    expect(isPublicPath("/Dev", "development")).toBe(false);
  });
  it("opens the cron route as one exact path, in production too, and nothing else under /api/telematics", () => {
    for (const env of ["production", "development", "test", undefined]) {
      expect(isPublicPath("/api/telematics/sync", env)).toBe(true);
      expect(isPublicPath("/api/telematics/sync/x", env)).toBe(false);
      expect(isPublicPath("/api/telematics/sync/", env)).toBe(false);
      expect(isPublicPath("/api/telematics/syncx", env)).toBe(false);
      expect(isPublicPath("/api/notifications/sweep", env)).toBe(true);
      expect(isPublicPath("/api/notifications/sweep/x", env)).toBe(false);
      expect(isPublicPath("/api/notifications", env)).toBe(false);
      expect(isPublicPath("/api/telematics", env)).toBe(false);
      expect(isPublicPath("/api/telematics/other", env)).toBe(false);
      expect(isPublicPath("/api/TELEMATICS/sync", env)).toBe(false);
      expect(isPublicPath("/api", env)).toBe(false);
    }
  });
  it("opens the driver upload link's page and its two routes, one token segment, nothing else", () => {
    const t = "A".repeat(43);
    for (const env of ["production", "development", undefined]) {
      expect(isPublicPath(`/u/${t}`, env)).toBe(true);
      expect(isPublicPath(`/api/u/${t}/start`, env)).toBe(true);
      expect(isPublicPath(`/api/u/${t}/confirm`, env)).toBe(true);
      expect(isPublicPath("/u", env)).toBe(false);
      expect(isPublicPath("/u/", env)).toBe(false);
      expect(isPublicPath(`/u/${t}/x`, env)).toBe(false);
      expect(isPublicPath(`/api/u/${t}`, env)).toBe(false);
      expect(isPublicPath(`/api/u/${t}/other`, env)).toBe(false);
      expect(isPublicPath(`/api/u/${t}/start/x`, env)).toBe(false);
      expect(isPublicPath("/ux/abc", env)).toBe(false);
      expect(isPublicPath("/loads/u/abc", env)).toBe(false);
    }
  });
});

describe("isRefusedDriverPath (review ruling 5)", () => {
  const t = "A".repeat(43);
  it("refuses every path under /u/ or /api/u/ that is not one of the three admitted shapes, in any letter case", () => {
    for (const p of ["/u", "/u/", "/api/u", "/api/u/", `/u/${t}/x`, `/api/u/${t}`, `/api/u/${t}/other`, `/api/u/${t}/start/`, `/api/u/${t}/start/x`, "/api/u/start", `/U/${t}`, `/API/U/${t}/start`, `/Api/u/${t}/confirm`]) {
      expect(isRefusedDriverPath(p), p).toBe(true);
    }
  });
  it("lets the three shapes and everything outside the two prefixes through", () => {
    for (const p of [`/u/${t}`, `/api/u/${t}/start`, `/api/u/${t}/confirm`, "/loads", "/loads/u/abc", "/users", "/api/users", "/ux", "/api/ux/x", "/login"]) {
      expect(isRefusedDriverPath(p), p).toBe(false);
    }
  });
});
