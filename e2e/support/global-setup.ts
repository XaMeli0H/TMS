// Runs once, after Playwright has started the app server (webServer) and
// before any test: the server under test must prove that its outbound block
// is armed. The preload (block-external.mjs) writes a marker named after this
// run's nonce (playwright.config.ts makes a new one per run and gives it only
// to the server it starts) once it has wrapped fetch. A server started by
// hand, an older server or one without the preload cannot have written it, so
// the whole suite stops here, before a page loads and before the settings
// scenario could send its fake token anywhere.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { armedServer, type ArmedMarker } from "./armed";
import { ARMED_DIR } from "./blocked";

/** Whether a process with this pid is alive (signal 0 only checks). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export default function globalSetup(): void {
  const nonce = process.env.E2E_RUN_NONCE ?? "";
  const port = String(Number(process.env.E2E_PORT || 3200));
  const markers: ArmedMarker[] = existsSync(ARMED_DIR)
    ? readdirSync(ARMED_DIR)
        .filter((f) => f.endsWith(".json"))
        .flatMap((f) => {
          try {
            return [JSON.parse(readFileSync(join(ARMED_DIR, f), "utf8")) as ArmedMarker];
          } catch {
            return [];
          }
        })
    : [];
  if (armedServer(markers, nonce, port, alive)) return;
  throw new Error(
    `The app server under test has not proved that it blocks outbound requests: no running "next start -p ${port}" wrote this run's marker (${markers.length} marker(s) found). No test was run. ` +
      "Let Playwright start the server itself (npx playwright test or npm run e2e, with nothing else listening on the port).",
  );
}
