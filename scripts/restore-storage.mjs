// Checks an extracted files archive against its manifest; with --upload also
// puts the files back into Storage. A stored file it can read is never
// rewritten. A row whose file is gone is refilled, and with --refill-unreadable
// (after a database restore) so is a row whose file cannot be read; every
// refill is read back, and one that does not read back counts as failed.
// Env (only for --upload): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { duplicateVerdict, isDuplicateError, objectFilePath, parseManifest, refillReadBack, restoreArgs, storedSizeFromResponse, summary } from "./storage-backup-lib.mjs";

const args = restoreArgs(process.argv.slice(2));
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!args || (args.upload && (!url || !key))) {
  console.error("usage: [SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… (needed for --upload)] node scripts/restore-storage.mjs <root> [--upload [--refill-unreadable]]");
  process.exit(1);
}
const { root, upload, refillUnreadable } = args;

let rows;
try {
  rows = parseManifest(await readFile(path.join(root, "manifest.tsv"), "utf8"));
} catch (e) {
  // A refusal names the manifest line; a read error keeps its code only (its message holds the path).
  const why = e instanceof Error && e.message.startsWith("manifest line ") ? e.message : typeof e?.code === "string" ? `fs ${e.code}` : "unreadable";
  console.error(`manifest refused: ${why}`);
  process.exit(1);
}

const rootAbs = path.resolve(root);
const counts = { objects: rows.length, "in the archive": 0, missing: 0, "wrong size": 0 };
const good = [];
for (const [index, row] of rows.entries()) {
  const file = path.resolve(rootAbs, objectFilePath(row.bucket, row.name));
  if (!file.startsWith(rootAbs + path.sep)) throw new Error("unsafe object name");
  let st = null;
  try {
    st = await stat(file);
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) {
    counts.missing += 1;
    console.error(`missing: row ${index + 1} (${row.bucket})`);
  } else if (row.size !== null && st.size !== row.size) {
    counts["wrong size"] += 1;
    console.error(`wrong size: row ${index + 1} (${row.bucket})`);
  } else {
    counts["in the archive"] += 1;
    good.push({ row, file, index });
  }
}

const bad = counts.missing + counts["wrong size"];
if (!upload) {
  console.log(summary(counts));
  process.exit(bad > 0 ? 1 : 0);
}

// Guard first: nothing is uploaded from an archive that fails the check.
if (bad > 0) {
  console.log(summary(counts));
  console.error("archive check failed; nothing uploaded");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const up = { uploaded: 0, "already there": 0, refilled: 0, different: 0, failed: 0 };

/**
 * Size of the stored FILE (a row's metadata is not enough: after a database
 * restore the rows exist without their files). A ranged GET through a signed
 * URL; the URL is never printed.
 * @returns {Promise<{ size: number } | { missing: true } | { error: true }>}
 */
async function storedFile(row) {
  try {
    const { data, error } = await supabase.storage.from(row.bucket).createSignedUrl(row.name, 60);
    if (error || !data?.signedUrl) return { error: true };
    const res = await fetch(data.signedUrl, { headers: { range: "bytes=0-0" }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    let body = null;
    if (res.status === 400 || res.status === 404) {
      body = await res.json().catch(() => null);
    } else {
      void res.body?.cancel().catch(() => undefined);
    }
    return storedSizeFromResponse({
      status: res.status,
      contentRange: res.headers.get("content-range"),
      contentLength: res.headers.get("content-length"),
      body,
    });
  } catch {
    return { error: true };
  }
}

let next = 0;
async function worker() {
  while (next < good.length) {
    const { row, file, index } = good[next++];
    const where = `row ${index + 1} (${row.bucket})`;
    try {
      const body = await readFile(file);
      const opts = { upsert: false, contentType: row.mimetype ?? undefined };
      const { error } = await supabase.storage.from(row.bucket).upload(row.name, body, opts);
      if (!error) {
        up.uploaded += 1;
      } else if (isDuplicateError(error)) {
        const verdict = duplicateVerdict(body.length, await storedFile(row), { refillUnreadable });
        if (verdict === "already_there") {
          up["already there"] += 1;
        } else if (verdict === "refill") {
          // The row's file is gone or, with --refill-unreadable, could not be read: the
          // upsert writes the archive's bytes under the row, and so may rewrite a stored
          // file that exists but could not be read (the accepted cost of the flag).
          // Read it back: a refill that did not stick counts as failed.
          const again = await supabase.storage.from(row.bucket).upload(row.name, body, { ...opts, upsert: true });
          if (again.error) throw new Error(`storage ${again.error.statusCode ?? again.error.status ?? "error"}`);
          if (!refillReadBack(body.length, await storedFile(row))) throw new Error("refill not readable");
          up.refilled += 1;
        } else if (verdict === "different") {
          up.different += 1;
          console.error(`different: ${where}: stored file differs from the archive, not overwritten`);
        } else {
          throw new Error("stored file unreadable");
        }
      } else {
        throw new Error(`storage ${error.statusCode ?? error.status ?? "error"}`);
      }
    } catch (e) {
      up.failed += 1;
      const code = e instanceof Error && /^(storage \w+|stored file unreadable|refill not readable)$/.test(e.message) ? e.message : typeof e?.code === "string" ? `fs ${e.code}` : "error";
      console.error(`failed: ${where}: ${code}`);
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
console.log(summary({ ...counts, ...up }));
process.exit(up.failed + up.different > 0 ? 1 : 0);
