// Downloads every object listed in <root>/manifest.tsv into <root>/files/...
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Exit 1 on any failure.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { objectFilePath, parseManifest, summary } from "./storage-backup-lib.mjs";

const root = process.argv[2];
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!root || !url || !key) {
  console.error("usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/backup-storage.mjs <root>");
  process.exit(1);
}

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
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const counts = { objects: 0, bytes: 0, "unchecked sizes": 0, failed: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(row) {
  const target = path.resolve(rootAbs, objectFilePath(row.bucket, row.name));
  if (!target.startsWith(rootAbs + path.sep)) throw new Error("unsafe object name");
  let last = "error"; // never holds a path or an object name
  for (const pause of [1000, 3000, 0]) {
    try {
      const { data, error } = await supabase.storage.from(row.bucket).download(row.name);
      if (error || !data) {
        // statusCode comes from the server's answer: keep it only when it is one word.
        const code = String(error?.statusCode ?? error?.status ?? "error");
        last = `storage ${/^\w+$/.test(code) ? code : "error"}`;
      } else {
        const buf = Buffer.from(await data.arrayBuffer());
        if (row.size !== null && buf.length !== row.size) {
          last = `size ${buf.length} of ${row.size}`;
        } else {
          try {
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, buf);
          } catch (e) {
            // The fs message carries the full path: keep the code only.
            last = `fs ${typeof e?.code === "string" ? e.code : "error"}`;
            throw new Error(last);
          }
          return buf.length;
        }
      }
    } catch {
      // `last` already holds a safe reason; anything else stays "error".
    }
    if (pause) await sleep(pause);
  }
  throw new Error(last);
}

let next = 0;
async function worker() {
  while (next < rows.length) {
    const index = next;
    const row = rows[next++];
    try {
      const n = await fetchOne(row);
      counts.objects += 1;
      counts.bytes += n;
      if (row.size === null) counts["unchecked sizes"] += 1;
    } catch (e) {
      counts.failed += 1;
      console.error(`failed: row ${index + 1} (${row.bucket}): ${e instanceof Error ? e.message : "error"}`);
    }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
console.log(summary(counts));
process.exit(counts.failed > 0 ? 1 : 0);
