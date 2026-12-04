// Parsing of the company file forms. Pure.
import { plausibleDateError } from "@/lib/format/date-range";
import { isIsoDate } from "@/lib/grid/url-state";
import { isUuid } from "@/lib/shell/choices";
import type { CompanyFileLinkType } from "@/types/database";

export const FILE_NOTE_MAX = 500;
export const CATEGORY_NAME_MAX = 60;
export const LINK_TYPES = ["driver", "truck", "trailer", "load"] as const satisfies readonly CompanyFileLinkType[];
export const LINK_LABELS: Record<CompanyFileLinkType, string> = { driver: "Driver", truck: "Truck", trailer: "Trailer", load: "Load" };

export function isLinkType(v: unknown): v is CompanyFileLinkType {
  return typeof v === "string" && (LINK_TYPES as readonly string[]).includes(v);
}

export const formText = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

export type FileDetails = { note: string | null; documentDate: string | null; expiresOn: string | null };
type Refused = { ok: false; fieldErrors: Record<string, string> };

/** The note and the two dates (fields note, document_date, expires_on); `today` is the room's day. */
export function parseFileDetails(form: FormData, today: string): { ok: true; value: FileDetails } | Refused {
  const fieldErrors: Record<string, string> = {};
  const note = formText(form, "note");
  if (note.length > FILE_NOTE_MAX) fieldErrors.note = "note_too_long";
  const day = (key: string): string | null => {
    const v = formText(form, key);
    if (v === "") return null;
    const problem = isIsoDate(v) ? plausibleDateError(v, "expiry", today) : "invalid_date";
    if (problem) fieldErrors[key] = problem;
    return v;
  };
  const value = { note: note === "" ? null : note, documentDate: day("document_date"), expiresOn: day("expires_on") };
  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, value };
}

/** The linked record (fields link_type, link_id); no type is no link. */
export function parseLink(form: FormData): { ok: true; type: CompanyFileLinkType | null; id: string | null } | Refused {
  const type = formText(form, "link_type");
  if (type === "") return { ok: true, type: null, id: null };
  if (!isLinkType(type)) return { ok: false, fieldErrors: { link_type: "invalid_choice" } };
  const id = formText(form, "link_id");
  if (id === "") return { ok: false, fieldErrors: { link_id: "required" } };
  if (!isUuid(id)) return { ok: false, fieldErrors: { link_id: "invalid_choice" } };
  return { ok: true, type, id: id.toLowerCase() };
}
