import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishedPort, resolveStack, stackMismatch } from "./local-stack";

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
