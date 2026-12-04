// Object names in the company-files bucket (migration 0048): <organization_id>/<uuid>.<ext>.
// No folder in the name, so moving a file never moves its object. Pure.
import { STORED_EXTENSIONS, type StoredExtension } from "@/lib/documents/file-check";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`);
const PATH_RE = new RegExp(`^(${UUID})/${UUID}\\.([a-z]+)$`);
const stored: readonly string[] = STORED_EXTENSIONS;

/** Throws on anything but lowercase uuids and a stored extension (a programming error). */
export function companyFilePath(org: string, file: string, ext: StoredExtension): string {
  if (!UUID_RE.test(org) || !UUID_RE.test(file) || !stored.includes(ext)) throw new Error("companyFilePath: bad parts");
  return `${org}/${file}.${ext}`;
}

/** The stored extension of a well-formed object name, else null. */
export function companyFileExt(path: string): StoredExtension | null {
  const m = PATH_RE.exec(path);
  return m !== null && stored.includes(m[2]) ? (m[2] as StoredExtension) : null;
}

/** True when `path` is a well-formed object name of this room. */
export function isCompanyFilePath(org: string, path: string): boolean {
  const m = PATH_RE.exec(path);
  return m !== null && m[1] === org && stored.includes(m[2]);
}
