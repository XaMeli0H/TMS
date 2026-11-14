// Writes .env.local from the running local Supabase stack. Never prints keys.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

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
if (existsSync(ENV_FILE)) {
  cronSecret = readFileSync(ENV_FILE, "utf8").match(/^CRON_SECRET=(.+)$/m)?.[1] ?? "";
}
if (!cronSecret) cronSecret = randomBytes(24).toString("hex");

const lines = [
  `NEXT_PUBLIC_SUPABASE_URL=${status.API_URL}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${status.PUBLISHABLE_KEY}`,
  `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
  "NEXT_PUBLIC_SITE_URL=http://localhost:3200",
  `CRON_SECRET=${cronSecret}`,
];
writeFileSync(ENV_FILE, lines.join("\n") + "\n", { mode: 0o600 });
console.log(`Wrote ${ENV_FILE} (${lines.length} variables).`);
