// Shared rules of the Storage files backup (docs/deployment.md, section 1a).
// Plain ESM: used by backup-storage.mjs, restore-storage.mjs and the workflow.

/** Buckets copied every night. */
export const BACKUP_BUCKETS = Object.freeze(["load-documents", "room-files", "company-files"]);
/** Buckets deliberately left out (the import files are throwaway uploads). */
export const NOT_BACKED_UP_BUCKETS = Object.freeze(["imports"]);

/**
 * @param {string} name
 * @returns {boolean}
 */
function safeName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 1024) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(name)) return false;
  if (name.startsWith("/")) return false;
  return name.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/**
 * @param {string} bucket
 * @param {string} name
 * @returns {string}
 */
export function objectFilePath(bucket, name) {
  if (!BACKUP_BUCKETS.includes(bucket) || !safeName(name)) throw new Error("unsafe object name");
  return `files/${bucket}/${name}`;
}

/**
 * @param {string} text
 * @returns {{ bucket: string, name: string, size: number | null, mimetype: string | null }[]}
 */
export function parseManifest(text) {
  const rows = [];
  const seen = new Set();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw.trim() === "") continue;
    const n = i + 1;
    const cols = raw.split("\t");
    if (cols.length !== 4) throw new Error(`manifest line ${n}: expected 4 columns, got ${cols.length}`);
    const [bucket, name, sizeText, mimeText] = cols;
    if (!BACKUP_BUCKETS.includes(bucket)) throw new Error(`manifest line ${n}: bucket is not backed up`);
    if (sizeText !== "" && !/^\d+$/.test(sizeText)) throw new Error(`manifest line ${n}: size is not a number`);
    if (!safeName(name)) throw new Error(`manifest line ${n}: unsafe object name`);
    const key = `${bucket}\u0000${name}`;
    if (seen.has(key)) throw new Error(`manifest line ${n}: repeated object`);
    seen.add(key);
    rows.push({
      bucket,
      name,
      size: sizeText === "" ? null : Number(sizeText),
      mimetype: mimeText === "" ? null : mimeText,
    });
  }
  return rows;
}

/**
 * @param {{ CLOUD_SUPABASE_URL?: string, CLOUD_DB_URL?: string }} env
 * @returns {string}
 */
export function projectUrl(env) {
  const set = (env.CLOUD_SUPABASE_URL ?? "").trim();
  if (set !== "") return set.replace(/\/+$/, "");
  const db = env.CLOUD_DB_URL ?? "";
  const m = /^postgres(?:ql)?:\/\/postgres\.([a-z0-9]{20})[:@]/.exec(db) ?? /@db\.([a-z0-9]{20})\.supabase\.co[:/]/.exec(db);
  if (!m) throw new Error("project ref not found in CLOUD_DB_URL");
  return `https://${m[1]}.supabase.co`;
}

/**
 * @param {Record<string, number>} counts
 * @returns {string}
 */
export function summary(counts) {
  return Object.entries(counts)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
}

/**
 * What to do when Storage answers "already exists" to an upload. `stored` is the
 * size read from the stored FILE (not its row), or says the file is missing, or
 * that it could not be read. With `refillUnreadable` (operator flag, after a
 * database restore) an unreadable file is refilled like a missing one; a
 * readable file of another size is never overwritten.
 * @param {number | null} archiveSize size of the archive's copy, null when unknown
 * @param {{ size: number } | { missing: true } | { error: true }} stored
 * @param {{ refillUnreadable?: boolean }} [opts]
 * @returns {"already_there" | "refill" | "different" | "failed"}
 */
export function duplicateVerdict(archiveSize, stored, opts = {}) {
  if ("missing" in stored && stored.missing) return "refill";
  if ("size" in stored && typeof stored.size === "number") {
    return archiveSize === null || stored.size === archiveSize ? "already_there" : "different";
  }
  return opts.refillUnreadable ? "refill" : "failed";
}

/**
 * Whether a refill stuck: the stored file, read back right after the upsert,
 * has the size of the archive's copy. A file that reads back missing,
 * unreadable or of another size was not put back (the run counts it as failed).
 * @param {number} archiveSize size of the bytes the refill uploaded
 * @param {{ size: number } | { missing: true } | { error: true }} after
 * @returns {boolean}
 */
export function refillReadBack(archiveSize, after) {
  return "size" in after && after.size === archiveSize;
}

/**
 * The command line of restore-storage.mjs: one archive folder, `--upload`, and
 * `--refill-unreadable` only together with `--upload`. Anything else (no folder
 * or two, an unknown flag, the refill flag alone) is a usage error, null, so a
 * mistyped command never runs as a check that exits 0.
 * @param {string[]} args the arguments after the script's path
 * @returns {{ root: string, upload: boolean, refillUnreadable: boolean } | null}
 */
export function restoreArgs(args) {
  const roots = args.filter((a) => !a.startsWith("-"));
  const flags = args.filter((a) => a.startsWith("-"));
  if (roots.length !== 1 || roots[0] === "") return null;
  if (flags.some((f) => f !== "--upload" && f !== "--refill-unreadable")) return null;
  const upload = flags.includes("--upload");
  const refillUnreadable = flags.includes("--refill-unreadable");
  if (refillUnreadable && !upload) return null;
  return { root: roots[0], upload, refillUnreadable };
}

/**
 * A duplicate answer of an upload: status code "409" only (a message match could
 * send an unrelated failure into the read-and-refill path).
 * @param {{ statusCode?: unknown, message?: unknown } | null | undefined} error
 * @returns {boolean}
 */
export function isDuplicateError(error) {
  return String(error?.statusCode ?? "") === "409";
}

/**
 * Classifies the ranged GET (`Range: bytes=0-0`) of a stored file.
 * @param {{ status: number, contentRange?: string | null, contentLength?: string | null, body?: unknown }} res
 * @returns {{ size: number } | { missing: true } | { error: true }}
 */
export function storedSizeFromResponse({ status, contentRange, contentLength, body }) {
  if (status === 206 || status === 416) {
    const m = contentRange ? /^bytes (?:\d+-\d+|\*)\/(\d+)$/.exec(contentRange.trim()) : null;
    return m ? { size: Number(m[1]) } : { error: true };
  }
  if (status === 200) {
    return contentLength != null && /^\d+$/.test(contentLength) ? { size: Number(contentLength) } : { error: true };
  }
  if (status === 400 || status === 404) {
    const b = body && typeof body === "object" ? /** @type {Record<string, unknown>} */ (body) : null;
    const notFound =
      b !== null &&
      (b.statusCode === "404" || b.error === "not_found" || b.error === "NoSuchKey" || b.code === "not_found" || b.code === "NoSuchKey");
    return notFound ? { missing: true } : { error: true };
  }
  return { error: true };
}
