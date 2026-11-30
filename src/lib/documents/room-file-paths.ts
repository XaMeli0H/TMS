// Object names in the room-files bucket (migration 0035):
// <organization_id>/<owner_type>/<owner id>/<uuid>.<ext>, all lowercase, ext
// one of the stored extensions; the company's owner id is the room id.
// room_files' check accepts exactly these. Pure.
import { STORED_EXTENSIONS, type StoredExtension } from "./file-check";
import type { RoomFileOwnerType } from "@/types/database";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID}$`);
const PATH_RE = new RegExp(`^(${UUID})/(truck|trailer|accident|company)/(${UUID})/(${UUID})\\.([a-z]+)$`);
const OWNER_TYPES: readonly string[] = ["truck", "trailer", "accident", "company"];

export type RoomFileOwner = { type: RoomFileOwnerType; id: string };
export type RoomFilePathParts = { org: string; owner: RoomFileOwner; file: string; ext: StoredExtension };

const isStoredExtension = (ext: string): ext is StoredExtension => (STORED_EXTENSIONS as readonly string[]).includes(ext);

/** The object name of a new room file; throws on anything but lowercase uuids, a known owner type and a stored extension (a programming error). */
export function roomFilePath(org: string, owner: RoomFileOwner, file: string, ext: StoredExtension): string {
  for (const [what, v] of [["room", org], ["owner", owner.id], ["file", file]] as const) {
    if (!UUID_RE.test(v)) throw new Error(`roomFilePath: the ${what} id is not a lowercase uuid`);
  }
  if (!OWNER_TYPES.includes(owner.type)) throw new Error("roomFilePath: not an owner type");
  if (owner.type === "company" && owner.id !== org) throw new Error("roomFilePath: a company's owner id is the room id");
  if (!isStoredExtension(ext)) throw new Error("roomFilePath: not a stored extension");
  return `${org}/${owner.type}/${owner.id}/${file}.${ext}`;
}

/** The parts of a well-formed object name, or null. */
export function parseRoomFilePath(path: string): RoomFilePathParts | null {
  const m = PATH_RE.exec(path);
  if (!m || !isStoredExtension(m[5])) return null;
  if (m[2] === "company" && m[3] !== m[1]) return null;
  return { org: m[1], owner: { type: m[2] as RoomFileOwnerType, id: m[3] }, file: m[4], ext: m[5] };
}

/** True when `path` is a well-formed object name inside this room's owner. */
export function isRoomFilePathFor(path: string, org: string, owner: RoomFileOwner): boolean {
  const p = parseRoomFilePath(path);
  return p !== null && p.org === org && p.owner.type === owner.type && p.owner.id === owner.id;
}
