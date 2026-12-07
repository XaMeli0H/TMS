// Starts the local Supabase stack when its database container is not running,
// so `npm run e2e` and `npm run qa:rls` work from a cold Docker (Outpost checks).
// A running stack is left alone; the stack check that follows still verifies it.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const toml = readFileSync("supabase/config.toml", "utf8");
const projectId = /^project_id\s*=\s*"([\w-]+)"\s*$/m.exec(toml)?.[1];
if (!projectId) {
  console.error("supabase/config.toml lacks project_id.");
  process.exit(1);
}
const container = `supabase_db_${projectId}`;
const port = spawnSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" });
if (port.status === 0 && port.stdout.trim()) process.exit(0);

console.log(`${container} is not running: starting the local stack.`);
const start = spawnSync("npm", ["run", "db:start"], { stdio: "inherit" });
process.exit(start.status ?? 1);
