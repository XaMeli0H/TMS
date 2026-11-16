// The size an uploaded .xlsx (a zip) declares before anything unzips it
// (Phase 12, security review). exceljs inflates and loads the whole workbook
// before the row cap can look at it, so a small file that unpacks into
// gigabytes would exhaust the server first. This reads the zip's End of
// Central Directory record and walks the central directory headers of the raw
// bytes: the number of entries and each entry's declared uncompressed size.
// Pure: no Node APIs, no dependency.
//
// The directory read here must be the one JSZip (inside exceljs) reads, or a
// crafted file could show this check one directory and JSZip another. So the
// file is refused when it is ambiguous: more than one End of Central Directory
// signature where a reader may look for it, a directory that does not end
// exactly at that record (JSZip would then shift every offset), entries whose
// local data overlap, the same name twice, or a Unicode path extra field
// (JSZip would use that name instead of the header's).
//
// Declared sizes can lie (a crafted file may say 1 KB and inflate to more), so
// workbook.ts also inflates every entry with a capped output
// (src/lib/imports/zip-inflate.ts) before exceljs sees the file; `files` below
// is what that step walks.

/** Limits for a spreadsheet uploaded under the 5 MB file limit: generous for real workbooks, far below what would hurt the server. */
export const ZIP_LIMITS = {
  /** Sum of the uncompressed sizes of all entries. */
  totalBytes: 50 * 1024 * 1024,
  /** Uncompressed size of any one entry. */
  entryBytes: 30 * 1024 * 1024,
  /** Entries in the central directory. */
  entries: 2000,
} as const;

export type ZipLimits = { totalBytes: number; entryBytes: number; entries: number };

/** One central directory entry, as written in its header. */
export type ZipEntry = {
  name: string;
  /** Compression method: 0 stored, 8 deflate. */
  method: number;
  /** General purpose bit flags (bit 0 encrypted, bit 3 sizes in a data descriptor). */
  flags: number;
  compressedSize: number;
  /** The uncompressed size the header declares; zip-inflate.ts checks it against the real one. */
  declaredSize: number;
  localHeaderOffset: number;
};

export type ZipSizeVerdict =
  | { ok: true; entries: number; totalBytes: number; files: ZipEntry[]; centralDirOffset: number }
  | { ok: false; reason: "not_zip" | "zip64" | "too_many_entries" | "entry_too_large" | "too_large" | "ambiguous" };

const EOCD_SIG = 0x06054b50;
const EOCD_LEN = 22;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_LOCATOR_LEN = 20;
const CDH_SIG = 0x02014b50;
const CDH_LEN = 46;
const LOCAL_LEN = 30;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
/** The Info-ZIP Unicode Path extra field: JSZip takes the name from it. */
const UNICODE_PATH_EXTRA = 0x7075;

/**
 * The offset of the End of Central Directory record, -1 when there is none,
 * or -2 when the signature appears more than once in the trailing window (the
 * record plus a comment of up to 64 KB). JSZip takes the last signature in the
 * file; a reader that takes another could see a different directory, so a
 * second candidate makes the file ambiguous. The one record's comment length
 * must end exactly at the end of the file.
 */
function findEocd(view: DataView): number {
  const last = view.byteLength - EOCD_LEN;
  const first = Math.max(0, last - MAX_COMMENT);
  let found = -1;
  // Up to the last four bytes: JSZip looks for the last signature anywhere, even one too close to the end to be a record.
  for (let at = view.byteLength - 4; at >= first; at--) {
    if (view.getUint32(at, true) !== EOCD_SIG) continue;
    if (found >= 0) return -2;
    found = at;
  }
  if (found < 0 || found > last) return -1;
  return found + EOCD_LEN + view.getUint16(found + 20, true) === view.byteLength ? found : -1;
}

/** Whether an extra field block lists a Unicode Path record. */
function hasUnicodePath(view: DataView, start: number, length: number): boolean {
  let at = start;
  const end = start + length;
  while (at + 4 <= end) {
    if (view.getUint16(at, true) === UNICODE_PATH_EXTRA) return true;
    at += 4 + view.getUint16(at + 2, true);
  }
  return false;
}

/**
 * Whether the zip in `bytes` stays within `limits` by what its central
 * directory declares, and the directory's entries when it does. Refuses a file
 * that is not a readable single-disk zip, any zip64 marker (a 5 MB spreadsheet
 * never needs zip64), an ambiguous layout (see the header comment), a local
 * header offset out of range, more entries than allowed, an entry declared
 * larger than allowed, or a declared total over the limit.
 */
export function checkZipSize(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): ZipSizeVerdict {
  if (bytes.byteLength < EOCD_LEN) return { ok: false, reason: "not_zip" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd === -2) return { ok: false, reason: "ambiguous" };
  if (eocd < 0) return { ok: false, reason: "not_zip" };

  if (eocd >= ZIP64_LOCATOR_LEN && view.getUint32(eocd - ZIP64_LOCATOR_LEN, true) === ZIP64_LOCATOR_SIG) return { ok: false, reason: "zip64" };
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const entries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (entries === U16_MAX || diskEntries === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) return { ok: false, reason: "zip64" };
  // A spanned (multi-disk) archive is nothing a spreadsheet program writes.
  if (disk !== 0 || cdDisk !== 0 || diskEntries !== entries) return { ok: false, reason: "not_zip" };
  if (entries > limits.entries) return { ok: false, reason: "too_many_entries" };
  if (cdOffset + cdSize > eocd) return { ok: false, reason: "not_zip" };
  // Bytes between the directory and its end record make JSZip shift every offset by their length.
  if (cdOffset + cdSize !== eocd) return { ok: false, reason: "ambiguous" };

  const decoder = new TextDecoder("utf-8");
  const names = new Set<string>();
  const files: ZipEntry[] = [];
  let at = cdOffset;
  const end = eocd;
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (at + CDH_LEN > end || view.getUint32(at, true) !== CDH_SIG) return { ok: false, reason: "not_zip" };
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const declaredSize = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localHeaderOffset = view.getUint32(at + 42, true);
    if (compressedSize === U32_MAX || declaredSize === U32_MAX || localHeaderOffset === U32_MAX) return { ok: false, reason: "zip64" };
    if (declaredSize > limits.entryBytes) return { ok: false, reason: "entry_too_large" };
    total += declaredSize;
    if (total > limits.totalBytes) return { ok: false, reason: "too_large" };
    const next = at + CDH_LEN + nameLength + extraLength + commentLength;
    if (next > end) return { ok: false, reason: "not_zip" };
    // The local header and the data must sit before the directory.
    if (localHeaderOffset + LOCAL_LEN + compressedSize > cdOffset) return { ok: false, reason: "not_zip" };
    if (hasUnicodePath(view, at + CDH_LEN + nameLength, extraLength)) return { ok: false, reason: "ambiguous" };
    // Decoded the way JSZip decodes (invalid bytes become U+FFFD), so two names it would merge count as one.
    const name = decoder.decode(bytes.subarray(at + CDH_LEN, at + CDH_LEN + nameLength));
    if (names.has(name)) return { ok: false, reason: "ambiguous" };
    names.add(name);
    files.push({ name, method, flags, compressedSize, declaredSize, localHeaderOffset });
    at = next;
  }
  // The headers must fill the directory exactly: anything else is a damaged or crafted file.
  if (at !== end) return { ok: false, reason: "not_zip" };

  // Each entry's local header and data must end before the next entry's local header begins.
  const byOffset = [...files].sort((a, b) => a.localHeaderOffset - b.localHeaderOffset);
  for (let i = 1; i < byOffset.length; i++) {
    const prev = byOffset[i - 1];
    if (prev.localHeaderOffset + LOCAL_LEN + prev.compressedSize > byOffset[i].localHeaderOffset) return { ok: false, reason: "ambiguous" };
  }
  return { ok: true, entries, totalBytes: total, files, centralDirOffset: cdOffset };
}
