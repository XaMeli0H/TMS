// Object names in the load-documents bucket (Phase 4):
// <organization_id>/<load_id>/<uuid>.<ext>, all lowercase, ext one of the
// stored extensions. load_documents' check and document_object_problem
// (migration 0008) accept exactly these. Pure.
import { STORED_EXTENSIONS, type StoredExtension } from "./file-check";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`);
const PATH_RE = new RegExp(`^(${UUID})/(${UUID})/(${UUID})\\.([a-z]+)$`);

export type DocumentPathParts = { org: string; load: string; file: string; ext: StoredExtension };

const isStoredExtension = (ext: string): ext is StoredExtension => (STORED_EXTENSIONS as readonly string[]).includes(ext);

/** The object name of a new document; throws on anything but lowercase uuids and a stored extension (a programming error). */
export function documentPath(org: string, load: string, file: string, ext: StoredExtension): string {
  for (const [what, v] of [["room", org], ["load", load], ["file", file]] as const) {
    if (!UUID_RE.test(v)) throw new Error(`documentPath: the ${what} id is not a lowercase uuid`);
  }
  if (!isStoredExtension(ext)) throw new Error("documentPath: not a stored extension");
  return `${org}/${load}/${file}.${ext}`;
}

/** The parts of a well-formed object name, or null. */
export function parseDocumentPath(path: string): DocumentPathParts | null {
  const m = PATH_RE.exec(path);
  if (!m || !isStoredExtension(m[4])) return null;
  return { org: m[1], load: m[2], file: m[3], ext: m[4] };
}

/** True when `path` is a well-formed object name inside this room's load. */
export function isDocumentPathFor(path: string, org: string, load: string): boolean {
  const p = parseDocumentPath(path);
  return p !== null && p.org === org && p.load === load;
}
