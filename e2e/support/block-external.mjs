// Preloaded into the app server under test (playwright.config.ts starts it
// with NODE_OPTIONS=--import=<this file's URL>): nothing the app does during the
// end-to-end checks may leave this machine. globalThis.fetch is wrapped before
// any app code loads; a request to any host other than 127.0.0.1, localhost
// or ::1 is refused the way a network failure is (a TypeError "fetch failed"
// whose cause is ECONNREFUSED), so the app takes its own offline path. Each
// refusal appends one line, the refused host and the time, to the file named
// by E2E_BLOCKED_LOG, where a test can count them (e2e/support/blocked.ts),
// and says so on stderr. Never the path, the query, a header or a body.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const LOG = process.env.E2E_BLOCKED_LOG || "";
const original = globalThis.fetch;

/** The URL a fetch call names, or null when it cannot be read (refused too). */
function urlOf(input) {
  try {
    if (typeof input === "string" || input instanceof URL) return new URL(String(input));
    if (input && typeof input.url === "string") return new URL(input.url);
  } catch {
    // fall through
  }
  return null;
}

function record(host) {
  const line = JSON.stringify({ host, at: new Date().toISOString(), pid: process.pid }) + "\n";
  try {
    if (LOG) {
      mkdirSync(dirname(LOG), { recursive: true });
      appendFileSync(LOG, line);
    }
  } catch {
    // Counting must never break the app; the stderr line still tells.
  }
  process.stderr.write(`[e2e] refused an outbound request to ${host}\n`);
}

if (typeof original === "function") {
  globalThis.fetch = function blockedFetch(input, init) {
    const url = urlOf(input);
    if (url && LOCAL_HOSTS.has(url.hostname)) return original.call(this, input, init);
    const host = url ? url.host : "(unreadable URL)";
    record(host);
    const cause = Object.assign(new Error(`connect ECONNREFUSED ${host} (blocked by the end-to-end checks)`), { code: "ECONNREFUSED" });
    return Promise.reject(new TypeError("fetch failed", { cause }));
  };
}
