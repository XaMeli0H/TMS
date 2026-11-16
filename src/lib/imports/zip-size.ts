// The size an uploaded .xlsx (a zip) declares before anything unzips it
// (Phase 12, security review). exceljs inflates and loads the whole workbook
// before the row cap can look at it, so a small file that unpacks into
// gigabytes would exhaust the server first. This reads the zip's End of
// Central Directory record and walks the central directory headers of the raw
// bytes: the number of entries and each entry's declared uncompressed size.
// Pure: no Node APIs, no dependency.
//
// Declared sizes can lie (a crafted file may say 1 KB and inflate to more),
// so readXlsx keeps its in-memory guards too; this check only stops the
// honest-looking bombs early and cheaply.

/** Limits for a spreadsheet uploaded under the 5 MB file limit: generous for real workbooks, far below what would hurt the server. */
export const ZIP_LIMITS = {
  /** Sum of the declared uncompressed sizes of all entries. */
  totalBytes: 50 * 1024 * 1024,
  /** Declared uncompressed size of any one entry. */
  entryBytes: 30 * 1024 * 1024,
  /** Entries in the central directory. */
  entries: 2000,
} as const;

export type ZipLimits = { totalBytes: number; entryBytes: number; entries: number };

export type ZipSizeVerdict =
  | { ok: true; entries: number; totalBytes: number }
  | { ok: false; reason: "not_zip" | "zip64" | "too_many_entries" | "entry_too_large" | "too_large" };

const EOCD_SIG = 0x06054b50;
const EOCD_LEN = 22;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_LOCATOR_LEN = 20;
const CDH_SIG = 0x02014b50;
const CDH_LEN = 46;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

/** The offset of the End of Central Directory record (searched backwards: a comment of up to 64 KB may follow it), or -1. */
function findEocd(view: DataView): number {
  const last = view.byteLength - EOCD_LEN;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let at = last; at >= first; at--) {
    if (view.getUint32(at, true) !== EOCD_SIG) continue;
    // The comment length must account for exactly the bytes after the record.
    if (at + EOCD_LEN + view.getUint16(at + 20, true) === view.byteLength) return at;
  }
  return -1;
}

/**
 * Whether the zip in `bytes` stays within `limits` by what its central
 * directory declares. Refuses a file that is not a readable single-disk zip,
 * any zip64 marker (a 5 MB spreadsheet never needs zip64), more entries than
 * allowed, an entry declared larger than allowed, or a declared total over the
 * limit.
 */
export function checkZipSize(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): ZipSizeVerdict {
  if (bytes.byteLength < EOCD_LEN) return { ok: false, reason: "not_zip" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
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

  let at = cdOffset;
  const end = cdOffset + cdSize;
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (at + CDH_LEN > end || view.getUint32(at, true) !== CDH_SIG) return { ok: false, reason: "not_zip" };
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    if (compressed === U32_MAX || size === U32_MAX) return { ok: false, reason: "zip64" };
    if (size > limits.entryBytes) return { ok: false, reason: "entry_too_large" };
    total += size;
    if (total > limits.totalBytes) return { ok: false, reason: "too_large" };
    at += CDH_LEN + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  // The headers must fill the directory exactly: anything else is a damaged or crafted file.
  if (at !== end) return { ok: false, reason: "not_zip" };
  return { ok: true, entries, totalBytes: total };
}
