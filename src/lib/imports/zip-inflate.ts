import "server-only";
import { inflateRawSync } from "node:zlib";
import { ZIP_LIMITS, type ZipEntry, type ZipLimits } from "./zip-size";

// The real sizes of an uploaded .xlsx (Phase 12, security review). The sizes
// in a zip's headers are written by whoever made the file: a deflate stream
// that declares 1 KB can inflate to gigabytes, and JSZip (inside exceljs) has
// no output cap, so it would allocate whatever the stream produces. Before
// exceljs sees the file, workbook.ts inflates every entry here with Node's
// zlib and an output cap, and refuses the file when an entry inflates past the
// limits or to a size other than the one it declares. Each inflated buffer is
// dropped right after it is measured. Server only (node:zlib); no dependency.

const LOCAL_SIG = 0x04034b50;
const LOCAL_LEN = 30;
const STORED = 0;
const DEFLATE = 8;
/** General purpose flag bit 0: traditional encryption; bit 6: strong encryption. */
const ENCRYPTED = 0x0001 | 0x0040;

export type ZipDirectory = { files: readonly ZipEntry[]; centralDirOffset: number };

export type InflateVerdict =
  | { ok: true; totalBytes: number }
  | { ok: false; reason: "local_header" | "method" | "encrypted" | "out_of_range" | "entry_too_large" | "too_large" | "size_mismatch" | "corrupt" };

/**
 * Whether every entry of the zip, read the way JSZip reads it (its local
 * header for where the data starts, the central directory for the method and
 * the compressed size, which also covers files whose local header leaves the
 * sizes to a data descriptor, flag bit 3), really inflates within `limits` and
 * to its declared size. Stops at the first refusal.
 */
export function verifyZipInflates(bytes: Uint8Array, directory: ZipDirectory, limits: ZipLimits = ZIP_LIMITS): InflateVerdict {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataEnd = directory.centralDirOffset;
  let total = 0;
  for (const entry of directory.files) {
    if (entry.flags & ENCRYPTED) return { ok: false, reason: "encrypted" };
    if (entry.method !== STORED && entry.method !== DEFLATE) return { ok: false, reason: "method" };

    const local = entry.localHeaderOffset;
    if (local + LOCAL_LEN > dataEnd) return { ok: false, reason: "out_of_range" };
    if (view.getUint32(local, true) !== LOCAL_SIG) return { ok: false, reason: "local_header" };
    if (view.getUint16(local + 6, true) & ENCRYPTED) return { ok: false, reason: "encrypted" };
    if (view.getUint16(local + 8, true) !== entry.method) return { ok: false, reason: "method" };
    const start = local + LOCAL_LEN + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const end = start + entry.compressedSize;
    if (end > dataEnd) return { ok: false, reason: "out_of_range" };

    const remaining = limits.totalBytes - total;
    const cap = Math.min(limits.entryBytes, remaining);
    const overCap = { ok: false, reason: cap === limits.entryBytes ? "entry_too_large" : "too_large" } as const;
    let size: number;
    if (entry.method === STORED) {
      size = entry.compressedSize;
      if (size > cap) return overCap;
    } else {
      try {
        // One byte over the cap tells "too large" from "exactly at the limit"; zlib stops there.
        size = inflateRawSync(bytes.subarray(start, end), { maxOutputLength: cap + 1 }).length;
      } catch (e) {
        const code = (e as { code?: unknown }).code;
        if (e instanceof RangeError || code === "ERR_BUFFER_TOO_LARGE") return overCap;
        return { ok: false, reason: "corrupt" };
      }
      if (size > cap) return overCap;
    }
    if (size !== entry.declaredSize) return { ok: false, reason: "size_mismatch" };
    total += size;
  }
  return { ok: true, totalBytes: total };
}
