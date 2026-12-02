// The room's own trailer types and ownership names (migration 0032, Settings ›
// Fleet lists): the kinds, the label rule, and how a picker's value names a
// preset ("dry_van") or a room's option ("option:<uuid>"). Pure: imported by
// client forms, the settings screen and the seed script.
import type { EntityTable } from "@/lib/masterdata/types";
import { isUuid } from "@/lib/shell/choices";
import { EQUIPMENT_TYPES } from "@/lib/trailers/model";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";

export type FleetOptionKind = "trailer_type" | "ownership";

/** The two lists in Settings › Fleet lists, with the presets each one extends. */
export const FLEET_OPTION_KINDS = [
  { value: "trailer_type", label: "Trailer types", presets: EQUIPMENT_TYPES },
  { value: "ownership", label: "Ownership", presets: OWNERSHIP_OPTIONS },
] as const satisfies readonly { value: FleetOptionKind; label: string; presets: readonly { value: string; label: string }[] }[];

export const isFleetOptionKind = (v: unknown): v is FleetOptionKind => v === "trailer_type" || v === "ownership";

/** The longest name (fleet_options.label: 1 to 40 characters, trimmed). */
export const FLEET_OPTION_LABEL_MAX = 40;

export const FLEET_OPTIONS_TABLE: EntityTable = {
  table: "fleet_options",
  entityType: "fleet_option",
  constraints: { fleet_options_label_active_key: "label" },
};

/** The picker value of a room's option. */
export const OPTION_PREFIX = "option:";
export const optionChoice = (id: string) => `${OPTION_PREFIX}${id}`;

/** The picker value of a unit's column pair: the preset, or "option:<id>" for "custom". */
export function choiceOf(value: string | null | undefined, optionId: string | null | undefined): string {
  if (value === "custom") return optionId ? optionChoice(optionId) : "";
  return value ?? "";
}

/**
 * A picker's posted value: a listed preset, or "option:<uuid>" (lower-cased).
 * "custom" itself is never a choice: it is what an option becomes.
 */
export function parseFleetChoice(raw: string, presets: readonly string[]): { value: string } | { error: string } {
  const s = raw.trim();
  if (s.startsWith(OPTION_PREFIX)) {
    const id = s.slice(OPTION_PREFIX.length);
    return isUuid(id) ? { value: optionChoice(id.toLowerCase()) } : { error: "invalid" };
  }
  return s !== "custom" && presets.includes(s) ? { value: s } : { error: "invalid" };
}

/** A parsed choice as the unit's two columns: a preset and no option, or "custom" and the option's id. */
export function splitFleetChoice(choice: string): { value: string; optionId: string | null } {
  return choice.startsWith(OPTION_PREFIX) ? { value: "custom", optionId: choice.slice(OPTION_PREFIX.length) } : { value: choice, optionId: null };
}

/** Collapses inner runs of spaces: "Lease  to own" and "Lease to own" are one name. */
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * The name of a new or renamed option: trimmed, inner spaces collapsed, 1 to
 * 40 characters, and not a built-in name of its list ("Owned", "Step deck"),
 * which would read as two of the same in the pickers.
 */
export function parseFleetOptionLabel(raw: string, kind: FleetOptionKind): { value: string } | { error: string } {
  const s = tidy(raw);
  if (s === "") return { error: "required" };
  if (s.length > FLEET_OPTION_LABEL_MAX) return { error: "too_long" };
  const presets = FLEET_OPTION_KINDS.find((k) => k.value === kind)!.presets as readonly { label: string }[];
  if (presets.some((p) => p.label.toLowerCase() === s.toLowerCase())) return { error: "fleet_option_builtin" };
  return { value: s };
}

/** A room's option as the pickers need it. */
export type FleetPickOption = { id: string; label: string; archived: boolean };

/** A room's place for one name of a list (0045): `entry` is a preset value or `optionChoice(id)`. */
export type FleetListLayout = { entry: string; position: number; hidden: boolean }[];

/**
 * `items` ordered by the room's layout: the ones with a row by position, then the others in their
 * own order (a name without a row keeps today's place, after the placed ones).
 */
export function orderByLayout<T extends { value: string }>(items: readonly T[], layout: FleetListLayout): T[] {
  const pos = new Map(layout.map((l) => [l.entry, l.position]));
  const placed = items.filter((i) => pos.has(i.value)).sort((a, b) => pos.get(a.value)! - pos.get(b.value)!);
  return [...placed, ...items.filter((i) => !pos.has(i.value))];
}

/**
 * The picker's entries: the presets, then the room's live options of the kind (by label), in the
 * room's order (`layout`); presets the room hid are left out; then the unit's current option when
 * it was archived since, so an edit does not drop it. The unit's current preset (`currentValue`)
 * stays even when hidden, marked "(hidden)", so a save keeps it.
 */
export function pickerEntries(
  presets: readonly { value: string; label: string }[],
  options: readonly FleetPickOption[],
  current: { id: string; label: string } | null,
  layout: FleetListLayout = [],
  currentValue: string | null = null,
): { value: string; label: string }[] {
  const hidden = new Set(layout.filter((l) => l.hidden && !l.entry.startsWith(OPTION_PREFIX)).map((l) => l.entry));
  const all = presets.map((p) => ({ value: p.value, label: p.label }));
  for (const o of options) if (!o.archived) all.push({ value: optionChoice(o.id), label: o.label });
  const out = orderByLayout(all, layout).flatMap((e) => (hidden.has(e.value) ? (e.value === currentValue ? [{ value: e.value, label: `${e.label} (hidden)` }] : []) : [e]));
  if (current && !out.some((o) => o.value === optionChoice(current.id))) out.push({ value: optionChoice(current.id), label: `${current.label} (archived)` });
  return out;
}
