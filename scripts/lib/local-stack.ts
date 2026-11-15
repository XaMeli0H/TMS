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
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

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

/**
 * The one check before anything destructive (`npm run seed`, `npm run e2e`'s
 * reset): null when the API URL in `env` (NEXT_PUBLIC_SUPABASE_URL, from
 * .env.local) is a local host and belongs to the stack `npm run db:*` would
 * act on, and that stack's container publishes its database port; otherwise
 * why not. `dockerDbPort` reads the container's published port and is called
 * only after the API port has matched, so on a mismatch no container is touched.
 */
export function preflightProblem(
  opts: { env: Record<string, string | undefined>; cwd: string; repoRoot: string },
  dockerDbPort: (container: string) => number | null,
): string | null {
  const apiUrl = opts.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!apiUrl) return "NEXT_PUBLIC_SUPABASE_URL is not set (locally: npm run env:local).";
  let host: string;
  try {
    host = new URL(apiUrl).hostname;
  } catch {
    return `The API URL ${apiUrl} is not a URL.`;
  }
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return `The API URL ${apiUrl} is not the local stack (localhost or 127.0.0.1).`;
  let stack: LocalStack;
  try {
    stack = resolveStack(opts);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  const early = stackMismatch(stack, apiUrl, stack.dbPort);
  if (early) return early;
  return stackMismatch(stack, apiUrl, dockerDbPort(stack.dbContainer));
}

/**
 * Env files that `next build` and `next start` read besides .env.local:
 * .env.production.local even wins over .env.local. The app under test gets
 * the vetted values in its process environment (playwright.config.ts), which
 * beats every file; this check refuses the confusing case anyway.
 */
export const OTHER_ENV_FILES = [".env.production.local", ".env.production", ".env"] as const;

/**
 * Null when none of OTHER_ENV_FILES in `dir` sets NEXT_PUBLIC_SUPABASE_URL to
 * something other than `vettedUrl`; otherwise why not (the file and its URL).
 */
export function envFileConflict(dir: string, vettedUrl: string): string | null {
  for (const name of OTHER_ENV_FILES) {
    const path = resolve(dir, name);
    if (!existsSync(path)) continue;
    let url: string | undefined;
    try {
      url = parseEnv(readFileSync(path, "utf8")).NEXT_PUBLIC_SUPABASE_URL;
    } catch {
      return `${path} cannot be read as an env file.`;
    }
    if (url !== undefined && url !== vettedUrl) {
      return `${path} sets NEXT_PUBLIC_SUPABASE_URL=${url}, not the checked ${vettedUrl}: the built app could talk to another project. Remove it or make it match.`;
    }
  }
  return null;
}
