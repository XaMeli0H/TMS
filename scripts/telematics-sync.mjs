// Runs the telematics cron sweep against the LOCAL app, as the cron would:
// POST http://localhost:<port>/api/telematics/sync with `Authorization: Bearer $CRON_SECRET`.
//
//   npm run telematics:sync                     one sweep against localhost:3200
//   npm run telematics:sync -- --port 3201      the same against 3201 (3200, 3201, 3202 only)
//   npm run telematics:sync -- --watch          one sweep every 60 seconds (Ctrl+C stops)
//   npm run telematics:sync -- --dry-run        print the target and stop
//
// The target is never taken from an environment variable: other projects on
// this machine listen on other localhost ports (3000, 3100), and the cron
// secret must never be posted there. Only CRON_SECRET comes from the
// environment or .env.local. The target is printed before the call; the
// secret never is. Prints one line per room:
//   <room id> ok 12 positions 9 clocks
//   <room id> ok 12 positions 9 clocks · auto import 2 added 1 skipped 0 plates
//   <room id> auth
//   <room id> skipped budget

const ALLOWED_PORTS = new Set(["3200", "3201", "3202"]);
const USAGE = "usage: npm run telematics:sync -- [--port 3200|3201|3202] [--watch] [--dry-run]";

function refuse(message) {
  console.error(`telematics:sync refuses: ${message}`);
  console.error(USAGE);
  process.exit(1);
}

// Every argument must be a known option, or the one value of a single --port:
// a positional, a short flag, `--port=…` or a second --port is refused, never ignored.
const args = process.argv.slice(2);
let port = "3200";
let portSeen = false;
const flags = new Set();
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--port") {
    if (portSeen) refuse("--port is given more than once.");
    portSeen = true;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) refuse("--port needs a value (3200, 3201 or 3202).");
    if (!ALLOWED_PORTS.has(value)) refuse(`port ${JSON.stringify(value)} is not 3200, 3201 or 3202.`);
    port = value;
    i++;
  } else if (a === "--watch" || a === "--dry-run") {
    flags.add(a);
  } else if (a.startsWith("--")) {
    refuse(`unknown option ${a}.`);
  } else {
    refuse(`unexpected argument ${JSON.stringify(a)}.`);
  }
}

try {
  process.loadEnvFile(".env.local");
} catch {
  // No file: the environment alone must carry CRON_SECRET.
}
const secret = process.env.CRON_SECRET;
if (!secret || secret.trim() === "") refuse("CRON_SECRET is not set (npm run env:local).");

const target = `http://localhost:${port}/api/telematics/sync`;
console.log(`POST ${target}`);
if (flags.has("--dry-run")) process.exit(0);

/** The automatic import's check, when the run held one: " · auto import 2 added 1 skipped 0 plates" or " · auto import <code>". */
function autoImport(r) {
  const a = r.autoImport;
  if (!a) return "";
  return a.code ? ` · auto import ${a.code}` : ` · auto import ${a.added} added ${a.skipped} skipped ${a.plates} plates`;
}

function line(r) {
  if (r.skipped) return `${r.organizationId} skipped ${r.skipped}`;
  if (r.ok) return `${r.organizationId} ok ${r.positions} positions ${r.clocks} clocks${autoImport(r)}`;
  return `${r.organizationId} ${r.code ?? "internal"}${autoImport(r)}`;
}

/** One sweep; true when the route answered 200. */
async function sweep() {
  let res;
  try {
    res = await fetch(target, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    console.error(`telematics:sync: no answer from localhost:${port} (is the app running?)`);
    return false;
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    console.error(`telematics:sync: ${res.status} ${body?.error ?? ""}`.trim());
    return false;
  }
  const rooms = Array.isArray(body?.rooms) ? body.rooms : [];
  if (rooms.length === 0) console.log("no enabled rooms");
  for (const r of rooms) console.log(line(r));
  return true;
}

if (flags.has("--watch")) {
  for (;;) {
    console.log(`── ${new Date().toISOString()}`);
    await sweep();
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
} else {
  process.exit((await sweep()) ? 0 : 1);
}
