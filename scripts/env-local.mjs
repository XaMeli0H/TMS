// Writes .env.local from the running local Supabase stack. Never prints keys.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { appleEnvLines } from "./lib/env-local-apple.mjs";

const ENV_FILE = ".env.local";

const out = execFileSync(process.execPath, ["scripts/supabase.mjs", "status", "-o", "env"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const status = Object.fromEntries(
  out
    .split("\n")
    .map((line) => line.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

const missing = ["API_URL", "PUBLISHABLE_KEY", "SERVICE_ROLE_KEY"].filter((k) => !status[k]);
if (missing.length) {
  console.error(`supabase status did not return: ${missing.join(", ")}. Is the stack running (npm run db:start)?`);
  process.exit(1);
}

let cronSecret = "";
const existing = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : null;
if (existing) {
  cronSecret = existing.match(/^CRON_SECRET=(.+)$/m)?.[1] ?? "";
}
if (!cronSecret) cronSecret = randomBytes(24).toString("hex");

const lines = [
  `NEXT_PUBLIC_SUPABASE_URL=${status.API_URL}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${status.PUBLISHABLE_KEY}`,
  `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
  "NEXT_PUBLIC_SITE_URL=http://localhost:3200",
  `CRON_SECRET=${cronSecret}`,
  // Apple Maps (docs/deployment.md): from the local .env.apple and .env.apple.p8 when both exist, else the lines already here.
  ...appleEnvLines({
    existing,
    appleEnv: existsSync(".env.apple") ? readFileSync(".env.apple", "utf8") : null,
    p8: existsSync(".env.apple.p8") ? readFileSync(".env.apple.p8", "utf8") : null,
  }),
];
writeFileSync(ENV_FILE, lines.join("\n") + "\n", { mode: 0o600 });
console.log(`Wrote ${ENV_FILE} (${lines.length} variables).`);
