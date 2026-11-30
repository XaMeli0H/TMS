// Kinds of room files (migration 0035) per owner type, with English labels
// and the module whose rights guard each owner's files. Pure: importable from
// client components.
import type { ModuleKey } from "@/lib/rights/modules";
import type { RoomFileKind, RoomFileOwnerType } from "@/types/database";

const FLEET_KINDS = ["registration", "insurance", "inspection", "title", "lease", "photo", "other"] as const satisfies readonly RoomFileKind[];

/** The kinds each owner type takes (room_files' check), in the upload menu's order. */
export const ROOM_FILE_KINDS: Record<RoomFileOwnerType, readonly RoomFileKind[]> = {
  truck: FLEET_KINDS,
  trailer: FLEET_KINDS,
  accident: ["police_report", "insurance_claim", "photo", "repair_estimate", "driver_statement", "citation", "other"],
  company: ["insurance_certificate", "operating_authority", "w9", "ifta_license", "other"],
};

export const ROOM_FILE_KIND_LABELS: Record<RoomFileKind, string> = {
  registration: "Registration",
  insurance: "Insurance",
  inspection: "Inspection",
  title: "Title",
  lease: "Lease",
  photo: "Photo",
  other: "Other",
  police_report: "Police report",
  insurance_claim: "Insurance claim",
  repair_estimate: "Repair estimate",
  driver_statement: "Driver statement",
  citation: "Citation",
  insurance_certificate: "Insurance certificate",
  operating_authority: "Operating authority",
  w9: "W-9",
  ifta_license: "IFTA license",
};

/** The module whose rights let someone add and remove the owner's files. */
export const ROOM_FILE_MODULE: Record<RoomFileOwnerType, ModuleKey> = {
  truck: "trucks",
  trailer: "trailers",
  accident: "safety",
  company: "admin",
};

/** True when `v` is a kind this owner type takes (own properties only). */
export function isRoomFileKind(owner: RoomFileOwnerType, v: unknown): v is RoomFileKind {
  if (typeof v !== "string" || !Object.hasOwn(ROOM_FILE_KINDS, owner)) return false;
  return (ROOM_FILE_KINDS[owner] as readonly string[]).includes(v);
}
