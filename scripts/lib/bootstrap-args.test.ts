import { confirmProblem, parseBootstrapArgs } from "./bootstrap-args";

describe("parseBootstrapArgs", () => {
  it("reads --reset-password and --confirm-host in both spellings", () => {
    expect(parseBootstrapArgs([])).toEqual({ resetPassword: false, confirmHost: null });
    expect(parseBootstrapArgs(["--reset-password", "--confirm-host", "abc.supabase.co"])).toEqual({ resetPassword: true, confirmHost: "abc.supabase.co" });
    expect(parseBootstrapArgs(["--confirm-host=abc.supabase.co"])).toEqual({ resetPassword: false, confirmHost: "abc.supabase.co" });
  });

  it("refuses a bare --yes, a --confirm-host without a host, and unknown options", () => {
    expect(parseBootstrapArgs(["--yes"])).toMatchObject({ error: expect.stringContaining("--confirm-host") });
    expect(parseBootstrapArgs(["--confirm-host"])).toMatchObject({ error: expect.stringContaining("needs the target host") });
    expect(parseBootstrapArgs(["--confirm-host", "--reset-password"])).toMatchObject({ error: expect.stringContaining("needs the target host") });
    expect(parseBootstrapArgs(["--confirm-host="])).toMatchObject({ error: expect.stringContaining("needs the target host") });
    expect(parseBootstrapArgs(["--bogus"])).toMatchObject({ error: expect.stringContaining("Unknown option --bogus") });
  });
});

describe("confirmProblem", () => {
  const cloud = "abc.supabase.co";

  it("the local stack needs no confirmation", () => {
    expect(confirmProblem("127.0.0.1", true, null, undefined)).toBeNull();
  });

  it("a remote host needs a confirmation naming exactly that host", () => {
    expect(confirmProblem(cloud, false, null, undefined)).toContain("--confirm-host abc.supabase.co");
    expect(confirmProblem(cloud, false, null, "")).toContain("without confirmation");
    expect(confirmProblem(cloud, false, cloud, undefined)).toBeNull();
    expect(confirmProblem(cloud, false, null, cloud)).toBeNull();
  });

  it("a confirmation for another host is refused, from the flag or the environment, even locally", () => {
    expect(confirmProblem(cloud, false, "xyz.supabase.co", undefined)).toContain("names xyz.supabase.co, but the target is abc.supabase.co");
    expect(confirmProblem(cloud, false, null, "ABC.supabase.co")).toContain("but the target is");
    expect(confirmProblem(cloud, false, cloud, "other.supabase.co")).toContain("names other.supabase.co");
    expect(confirmProblem("localhost", true, cloud, undefined)).toContain("but the target is localhost");
  });
});
