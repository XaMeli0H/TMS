import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envFileConflict, preflightProblem, publishedPort, resolveStack, stackMismatch } from "./local-stack";

const config = (id: string, api: number, db: number) =>
  `project_id = "${id}"\n\n[api]\nenabled = true\nport = ${api}\n\n[db]\nport = ${db}\nshadow_port = ${db - 2}\n\n[studio]\nport = ${db + 1}\n`;

let root: string;
let worktree: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tms-stack-"));
  mkdirSync(join(root, "supabase"));
  writeFileSync(join(root, "supabase", "config.toml"), config("tms", 55321, 55322));
  worktree = join(root, "wt", ".stack");
  mkdirSync(join(worktree, "supabase"), { recursive: true });
  writeFileSync(join(worktree, "supabase", "config.toml"), config("tms_b", 56321, 56322));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("resolveStack", () => {
  it("without SUPABASE_WORKDIR: the repository's own stack", () => {
    expect(resolveStack({ env: {}, cwd: join(root, "wt"), repoRoot: root })).toMatchObject({ projectId: "tms", apiPort: 55321, dbPort: 55322, dbContainer: "supabase_db_tms" });
  });

  it("with SUPABASE_WORKDIR (relative to the current directory, or absolute): that stack", () => {
    expect(resolveStack({ env: { SUPABASE_WORKDIR: ".stack" }, cwd: join(root, "wt"), repoRoot: root })).toMatchObject({ projectId: "tms_b", apiPort: 56321, dbPort: 56322, dbContainer: "supabase_db_tms_b" });
    expect(resolveStack({ env: { SUPABASE_WORKDIR: worktree }, cwd: "/", repoRoot: root }).dbContainer).toBe("supabase_db_tms_b");
  });

  it("refuses a workdir without a config, or a config without the ports", () => {
    expect(() => resolveStack({ env: { SUPABASE_WORKDIR: "nowhere" }, cwd: root, repoRoot: root })).toThrow(/No Supabase config/);
    writeFileSync(join(root, "supabase", "config.toml"), 'project_id = "tms"\n');
    expect(() => resolveStack({ env: {}, cwd: root, repoRoot: root })).toThrow(/lacks project_id/);
  });
});

describe("stackMismatch", () => {
  it("passes only when the API URL and the container both belong to the stack", () => {
    const main = resolveStack({ env: {}, cwd: root, repoRoot: root });
    const other = resolveStack({ env: { SUPABASE_WORKDIR: worktree }, cwd: root, repoRoot: root });
    expect(stackMismatch(main, "http://127.0.0.1:55321", 55322)).toBeNull();
    // The worktree's stack selected, but .env.local still points at the main API.
    expect(stackMismatch(other, "http://127.0.0.1:55321", 56322)).toMatch(/is not the stack in .*API port is 56321/);
    // The right API, but the container answering is another stack's.
    expect(stackMismatch(other, "http://127.0.0.1:56321", 55322)).toMatch(/belongs to another stack/);
    expect(stackMismatch(main, "http://127.0.0.1:55321", null)).toMatch(/not running/);
  });
});

describe("publishedPort", () => {
  it("reads the host port from docker port output", () => {
    expect(publishedPort("0.0.0.0:55322\n[::]:55322\n")).toBe(55322);
    expect(publishedPort("")).toBeNull();
  });
});

describe("preflightProblem", () => {
  const ports: Record<string, number> = { supabase_db_tms: 55322, supabase_db_tms_b: 56322 };
  const docker = (calls: string[]) => (container: string) => {
    calls.push(container);
    return ports[container] ?? null;
  };

  it("passes when .env.local's API is the stack db:* would act on, and that container is up", () => {
    const calls: string[] = [];
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321" }, cwd: root, repoRoot: root }, docker(calls))).toBeNull();
    expect(calls).toEqual(["supabase_db_tms"]);
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://localhost:56321", SUPABASE_WORKDIR: worktree }, cwd: root, repoRoot: root }, docker([]))).toBeNull();
  });

  it("refuses another stack's API without touching any container", () => {
    const calls: string[] = [];
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:56321" }, cwd: root, repoRoot: root }, docker(calls))).toMatch(/is not the stack in/);
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321", SUPABASE_WORKDIR: worktree }, cwd: root, repoRoot: root }, docker(calls))).toMatch(/API port is 56321/);
    expect(calls).toEqual([]);
  });

  it("refuses a non-local or missing API URL, a missing config, and a stopped stack", () => {
    const calls: string[] = [];
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }, cwd: root, repoRoot: root }, docker(calls))).toMatch(/not the local stack/);
    expect(preflightProblem({ env: {}, cwd: root, repoRoot: root }, docker(calls))).toMatch(/not set/);
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "nonsense" }, cwd: root, repoRoot: root }, docker(calls))).toMatch(/not a URL/);
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321", SUPABASE_WORKDIR: "nowhere" }, cwd: root, repoRoot: root }, docker(calls))).toMatch(/No Supabase config/);
    expect(calls).toEqual([]);
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321" }, cwd: root, repoRoot: root }, () => null)).toMatch(/not running/);
    // The right API port, but the container answering is another stack's.
    expect(preflightProblem({ env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321" }, cwd: root, repoRoot: root }, () => 56322)).toMatch(/belongs to another stack/);
  });
});

describe("envFileConflict", () => {
  const vetted = "http://127.0.0.1:56321";
  it("passes when no other env file exists, or the ones that exist agree or say nothing about the URL", () => {
    expect(envFileConflict(root, vetted)).toBeNull();
    writeFileSync(join(root, ".env"), `NEXT_PUBLIC_SUPABASE_URL=${vetted}\nCRON_SECRET=x\n`);
    writeFileSync(join(root, ".env.production"), "TMS_GEOCODER=none\n");
    expect(envFileConflict(root, vetted)).toBeNull();
  });

  it.each([".env.production.local", ".env.production", ".env"])("refuses %s naming another API URL", (name) => {
    writeFileSync(join(root, name), "# another stack\nNEXT_PUBLIC_SUPABASE_URL=\"http://127.0.0.1:55321\"\n");
    const problem = envFileConflict(root, vetted);
    expect(problem).toContain(join(root, name));
    expect(problem).toContain("http://127.0.0.1:55321");
  });

  it("refuses a hosted project in .env.production.local even when .env agrees", () => {
    writeFileSync(join(root, ".env"), `NEXT_PUBLIC_SUPABASE_URL=${vetted}\n`);
    writeFileSync(join(root, ".env.production.local"), "NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co\n");
    expect(envFileConflict(root, vetted)).toMatch(/\.env\.production\.local sets NEXT_PUBLIC_SUPABASE_URL=https:\/\/abc\.supabase\.co/);
  });
});
