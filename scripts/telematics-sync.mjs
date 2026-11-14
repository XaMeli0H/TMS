// Runs the telematics cron sweep against the LOCAL app, as Vercel Cron would:
// POST <site URL>/api/telematics/sync with `Authorization: Bearer $CRON_SECRET`.
//
//   npm run telematics:sync            one sweep
//   npm run telematics:sync -- --watch one sweep every 60 seconds (Ctrl+C stops)
//
// Reads .env.local (variables already set in the environment win, so
// NEXT_PUBLIC_SITE_URL=http://localhost:3201 targets another local port).
// Refuses any host but localhost or 127.0.0.1. Prints one line per room:
//   <room id> ok 12 positions 9 clocks
//   <room id> auth
//   <room id> skipped budget
// The secret is never printed.

try {
  process.loadEnvFile(".env.local");
} catch {
  // No file: the environment alone must carry the values.
}

const site = process.env.NEXT_PUBLIC_SITE_URL;
const secret = process.env.CRON_SECRET;
if (!site || !secret || secret.trim() === "") {
  console.error("telematics:sync needs NEXT_PUBLIC_SITE_URL and CRON_SECRET (npm run env:local).");
  process.exit(1);
}
let target;
try {
  target = new URL("/api/telematics/sync", site);
} catch {
  console.error("telematics:sync: NEXT_PUBLIC_SITE_URL is not a URL.");
  process.exit(1);
}
if (target.protocol !== "http:" || (target.hostname !== "localhost" && target.hostname !== "127.0.0.1")) {
  console.error(`telematics:sync refuses to run against ${target.host}: only http://localhost or http://127.0.0.1.`);
  process.exit(1);
}

function line(r) {
  if (r.skipped) return `${r.organizationId} skipped ${r.skipped}`;
  if (r.ok) return `${r.organizationId} ok ${r.positions} positions ${r.clocks} clocks`;
  return `${r.organizationId} ${r.code ?? "internal"}`;
}

/** One sweep; true when the route answered 200. */
async function sweep() {
  let res;
  try {
    res = await fetch(target, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    console.error(`telematics:sync: no answer from ${target.origin} (is the app running?)`);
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

if (process.argv.includes("--watch")) {
  for (;;) {
    console.log(`── ${new Date().toISOString()}`);
    await sweep();
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
} else {
  process.exit((await sweep()) ? 0 : 1);
}
