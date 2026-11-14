// Which local Supabase stack a script is talking to, for the scripts that run
// SQL inside the stack's database container (scripts/qa-invites.ts).
//
// The stack is chosen the way `npm run db:*` (scripts/supabase.mjs → the
// Supabase CLI) chooses it: SUPABASE_WORKDIR when set (relative to the current
// directory), otherwise the repository root. Its supabase/config.toml gives the
// project id (container `supabase_db_<id>`), the API port and the database port.
// Before any SQL is sent, checkStack() confirms that the API URL in the
// environment and the container's published database port both belong to that
// stack; otherwise SQL would reach one stack while the API calls reach another.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type LocalStack = { workdir: string; configPath: string; projectId: string; apiPort: number; dbPort: number; dbContainer: string };

function section(toml: string, name: string): string {
  const start = toml.search(new RegExp(`^\\[${name}\\]\\s*$`, "m"));
  if (start < 0) return "";
  const rest = toml.slice(start).split("\n").slice(1);
  const end = rest.findIndex((l) => /^\[/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

function intKey(body: string, key: string): number | null {
  const m = new RegExp(`^${key}\\s*=\\s*(\\d+)\\s*$`, "m").exec(body);
  return m ? Number(m[1]) : null;
}

/** The stack of `SUPABASE_WORKDIR` (or `repoRoot`), read from its supabase/config.toml. Throws a sentence on anything missing. */
export function resolveStack(opts: { env: Record<string, string | undefined>; cwd: string; repoRoot: string }): LocalStack {
  const workdir = opts.env.SUPABASE_WORKDIR ? resolve(opts.cwd, opts.env.SUPABASE_WORKDIR) : resolve(opts.repoRoot);
  const configPath = resolve(workdir, "supabase", "config.toml");
  let toml: string;
  try {
    toml = readFileSync(configPath, "utf8");
  } catch {
    throw new Error(`No Supabase config at ${configPath} (SUPABASE_WORKDIR=${opts.env.SUPABASE_WORKDIR ?? "unset"}).`);
  }
  const projectId = /^project_id\s*=\s*"([\w-]+)"\s*$/m.exec(toml)?.[1];
  const apiPort = intKey(section(toml, "api"), "port");
  const dbPort = intKey(section(toml, "db"), "port");
  if (!projectId || !apiPort || !dbPort) throw new Error(`${configPath} lacks project_id, [api] port or [db] port.`);
  return { workdir, configPath, projectId, apiPort, dbPort, dbContainer: `supabase_db_${projectId}` };
}

/**
 * Null when the API URL and the container's published database port both
 * belong to `stack`; otherwise why not. `containerDbPort` is the host port
 * Docker publishes for the container's 5432 (null: no such container or port).
 */
export function stackMismatch(stack: LocalStack, apiUrl: string, containerDbPort: number | null): string | null {
  let port: number;
  try {
    const u = new URL(apiUrl);
    port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  } catch {
    return `The API URL ${apiUrl} is not a URL.`;
  }
  if (port !== stack.apiPort) {
    return `The API URL ${apiUrl} is not the stack in ${stack.workdir} (its API port is ${stack.apiPort}). Run npm run env:local for this stack, or set SUPABASE_WORKDIR to the stack the API URL belongs to.`;
  }
  if (containerDbPort === null) return `The container ${stack.dbContainer} of the stack in ${stack.workdir} is not running or publishes no database port.`;
  if (containerDbPort !== stack.dbPort) {
    return `The container ${stack.dbContainer} publishes its database on ${containerDbPort}, but the stack in ${stack.workdir} uses ${stack.dbPort}: it belongs to another stack.`;
  }
  return null;
}

/** The host port published for "5432/tcp" in `docker port <container> 5432/tcp` output ("0.0.0.0:55322", "[::]:55322"). */
export function publishedPort(dockerPortOutput: string): number | null {
  const m = /:(\d+)\s*$/m.exec(dockerPortOutput.trim().split("\n")[0] ?? "");
  return m ? Number(m[1]) : null;
}
