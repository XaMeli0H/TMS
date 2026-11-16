// The first check of an import upload (Phase 12), before anything is signed:
// the file's name and size as the browser reports them. Pure: the upload
// form shows the same limits. The stored bytes are checked again on the
// server when the file is read (workbook.ts: an xlsx is a zip, a csv is text).
import { MAX_FILE_BYTES } from "./table";

export const IMPORT_TYPES = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
} as const;

export type ImportFileKind = keyof typeof IMPORT_TYPES;

/** The file input's accept attribute. */
export const IMPORT_ACCEPT = ".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type UploadPlan =
  | { ok: true; name: string; kind: ImportFileKind; contentType: string; objectName: string; size: number }
  | { ok: false; code: "required" | "import_file_type" | "import_file_too_large" | "import_file_empty" };

/**
 * The upload of a file named `name` of `size` bytes: an .xlsx or .csv up to
 * 5 MB. `objectName` is the storage object's name: the file's name with
 * anything but letters, digits, dot, dash and underscore replaced, at most
 * 100 characters, its extension kept.
 */
export function planImportUpload(input: { name: unknown; size: unknown }): UploadPlan {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 200) : "";
  if (name === "") return { ok: false, code: "required" };
  const m = /\.(xlsx|csv)$/i.exec(name);
  if (!m) return { ok: false, code: "import_file_type" };
  const kind = m[1].toLowerCase() as ImportFileKind;
  const size = typeof input.size === "string" ? Number(input.size) : typeof input.size === "number" ? input.size : NaN;
  if (!Number.isInteger(size) || size < 0) return { ok: false, code: "required" };
  if (size === 0) return { ok: false, code: "import_file_empty" };
  if (size > MAX_FILE_BYTES) return { ok: false, code: "import_file_too_large" };
  const stem = name
    .slice(0, -(kind.length + 1))
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 90);
  return { ok: true, name, kind, contentType: IMPORT_TYPES[kind], objectName: `${stem || "import"}.${kind}`, size };
}

/** `<organization_id>/<run_id>/<object>`: the run's object in the bucket "imports". */
export const importObjectPath = (organizationId: string, runId: string, objectName: string) => `${organizationId}/${runId}/${objectName}`;

/** Whether `path` is an object of run `runId` in room `organizationId`. */
export function isImportPathFor(path: string, organizationId: string, runId: string): boolean {
  const parts = path.split("/");
  return parts.length === 3 && parts[0] === organizationId && parts[1] === runId && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(parts[2]) && !parts[2].includes("..");
}
