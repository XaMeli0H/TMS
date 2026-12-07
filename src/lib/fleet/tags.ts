// Truck tags (0053): the palette, the name rule and the helpers of the board's Tag filter and CSV. Pure.
import type { FilterDef } from "@/lib/grid/types";
import type { TruckTagColor } from "@/types/database";

export type TagColor = TruckTagColor;

/** The palette in display order: each key is a design token of globals.css (TAG_DOT_CLASS), never a raw colour. */
export const TAG_COLORS = ["blue", "teal", "green", "yellow", "orange", "red", "pink", "violet", "gray"] as const satisfies readonly TagColor[];

export const TAG_DOT_CLASS: Record<TagColor, string> = {
  blue: "bg-d-blue",
  teal: "bg-d-teal",
  green: "bg-d-ok",
  yellow: "bg-d-warn",
  orange: "bg-d-orange",
  red: "bg-d-bad",
  pink: "bg-d-pink",
  violet: "bg-d-violet",
  gray: "bg-d-idle",
};

export const TAG_NAME_MAX = 24;

/** A tag name trimmed, 1..24 characters; null when it is not a string, empty or too long. */
export function parseTagName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  return name.length >= 1 && name.length <= TAG_NAME_MAX ? name : null;
}

export function isTagColor(v: unknown): v is TagColor {
  return typeof v === "string" && (TAG_COLORS as readonly string[]).includes(v);
}

/** The board's Tag filter over the room's live tags: a link with an unknown or archived id loses that id. */
export function tagFilterDef(tags: { id: string; name: string }[]): FilterDef {
  return { key: "tag", label: "Tag", type: "enum", options: tags.map((t) => ({ value: t.id, label: t.name })) };
}

/** The tag names of a truck for the CSV. */
export function tagsText(tags: { name: string }[]): string {
  return tags.map((t) => t.name).join(", ");
}
