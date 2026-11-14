// Where the app server under test records the outbound requests it was
// refused (e2e/support/block-external.mjs), and how a test reads them. The
// file lives in the test output directory, so it is git-ignored; it is never
// truncated during a run, so a test compares counts before and after its own
// steps.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The preload's file URL, for NODE_OPTIONS=--import. */
export const BLOCK_PRELOAD = pathToFileURL(resolve(__dirname, "block-external.mjs")).href;

/** Where the preload of each process it armed writes its marker (`<nonce>-<pid>.json`); the output directory is emptied at the start of every run. */
export const ARMED_DIR = resolve(__dirname, "..", "..", "test-results", "armed");

/** One line per refused request: {"host":"api.samsara.com","at":"…","pid":…}. */
export const BLOCKED_LOG = resolve(__dirname, "..", "..", "test-results", "blocked-requests.log");

/** The hosts refused so far, in order (empty before the first refusal). */
export function blockedHosts(): string[] {
  if (!existsSync(BLOCKED_LOG)) return [];
  return readFileSync(BLOCKED_LOG, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => (JSON.parse(l) as { host: string }).host);
}
