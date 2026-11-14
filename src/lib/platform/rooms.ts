// Validation and display rules of the platform's rooms screen (spec 5.3). Pure,
// no I/O, safe to import from client components and tests. The cross-room reads
// live in src/lib/platform/room-queries.ts; the writes in
// src/lib/actions/platform-rooms.ts.
import { US_TIMEZONES } from "@/lib/format/datetime";
import type { GridSchema } from "@/lib/grid/types";
import { MODULE_KEYS, MODULES, type ModuleKey } from "@/lib/rights/modules";
import { cleanName } from "@/lib/shell/choices";

/** Same limit as the company form (src/lib/actions/organization.ts). */
export const MAX_ROOM_NAME = 120;

/**
 * Modules a platform admin switches on or off. `admin` (team, rights and the
 * company form) is always on and never stored: the SQL default of
 * organizations.enabled_modules leaves it out, module_org_ids() and
 * accessLevel() treat it as enabled whether listed or not.
 */
export const SWITCHABLE_MODULES: ModuleKey[] = MODULE_KEYS.filter((k) => k !== "admin");

/** Label of a switchable module (the menu's label); unbuilt modules are marked in the form, not here. */
export function moduleLabel(key: ModuleKey): string {
  return MODULES.find((m) => m.key === key)?.label ?? key;
}

export type RoomInput = { name: string; timezone: string; enabledModules: string[] };
export type ValidRoom = { name: string; timezone: string; enabledModules: ModuleKey[] };

/**
 * The name is checked first, then the time zone; codes are keys of
 * src/lib/errors/messages.ts. Modules: catalogue keys only, once each, in
 * catalogue order, `admin` dropped (always on); anything else is ignored, so a
 * hand-made post cannot store an unknown key (the SQL check would refuse it).
 */
export function validateRoomInput(i: RoomInput): { ok: true; value: ValidRoom } | { ok: false; field: string; code: string } {
  const name = cleanName(i.name);
  if (!name) return { ok: false, field: "name", code: "room_name_required" };
  if (name.length > MAX_ROOM_NAME) return { ok: false, field: "name", code: "room_name_too_long" };
  if (!US_TIMEZONES.some((z) => z.value === i.timezone)) return { ok: false, field: "timezone", code: "invalid_timezone" };
  const wanted = new Set(i.enabledModules);
  return { ok: true, value: { name, timezone: i.timezone, enabledModules: SWITCHABLE_MODULES.filter((k) => wanted.has(k)) } };
}

function text(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}

/** The room fields of a posted form: `name`, `timezone` and one `enabled_modules` entry per ticked box. */
export function parseRoomForm(form: FormData): RoomInput {
  return {
    name: text(form, "name"),
    timezone: text(form, "timezone"),
    enabledModules: form.getAll("enabled_modules").filter((v): v is string => typeof v === "string"),
  };
}

/** Status of a room in the grid. */
export type RoomStatus = "active" | "archived";
export const ROOM_STATUS_LABEL: Record<RoomStatus, string> = { active: "Active", archived: "Archived" };

/** "Central" for America/Chicago; the zone itself when it is not one of ours. */
export function timezoneLabel(tz: string): string {
  return US_TIMEZONES.find((z) => z.value === tz)?.label ?? tz;
}

/** URL state of the rooms grid: two tabs, sortable columns, quick search on the name. */
export const ROOMS_SCHEMA: GridSchema = {
  tabs: ["active", "archived"],
  defaultTab: "active",
  sortable: ["name", "timezone", "members", "modules", "created"],
  filters: [],
  defaultSort: { key: "name", dir: "asc" },
};

/** One row of the rooms grid, as the platform list returns it. */
export type RoomRow = {
  id: string;
  name: string;
  timezone: string;
  enabledModules: ModuleKey[];
  /** Active members. */
  memberCount: number;
  /** Switchable modules switched on (admin not counted). */
  moduleCount: number;
  status: RoomStatus;
  createdAt: string;
  updatedAt: string;
};
