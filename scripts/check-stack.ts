// Runs first in `npm run seed` and `npm run e2e`: refuses, before any reset or
// write, unless .env.local's API URL is the local stack that `npm run db:*`
// acts on (SUPABASE_WORKDIR, else this checkout's supabase/config.toml), and
// no other env file the built app reads (.env.production.local,
// .env.production, .env) names another API URL.
// Otherwise a run could reset one stack and then seed and test another.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { envFileConflict, preflightProblem, publishedPort } from "./lib/local-stack";

// Values already in the environment win; missing ones come from .env.local (as in scripts/lib/target.ts).
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const problem = preflightProblem({ env: process.env, cwd: process.cwd(), repoRoot: process.cwd() }, (container) => {
  try {
    return publishedPort(execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
});
const conflict = problem ? null : envFileConflict(process.cwd(), process.env.NEXT_PUBLIC_SUPABASE_URL as string);
if (problem || conflict) {
  console.error(`Stack check failed, nothing was reset or written: ${problem ?? conflict}`);
  process.exit(1);
}
