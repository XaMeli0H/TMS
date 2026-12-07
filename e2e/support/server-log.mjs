// Preloaded into the app server under test (and its build) with
// NODE_OPTIONS=--import, next to block-external.mjs: a copy of everything the
// process writes to stderr goes to E2E_SERVER_LOG as well. A page that fails
// on the server shows only "Something went wrong" and a digest in the browser;
// the server's own error line, with the message, is in this file after a run
// (test-results/server.log, emptied with the output directory at the start of
// every run). Without E2E_SERVER_LOG it does nothing.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const file = process.env.E2E_SERVER_LOG;

if (file) {
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch {
    // The copy is a convenience: a log that cannot be written never stops the server.
  }
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => {
    try {
      appendFileSync(file, typeof chunk === "string" ? chunk : Buffer.from(chunk));
    } catch {
      // As above: the server's own stderr still gets the line.
    }
    return write(chunk, ...rest);
  };
}
