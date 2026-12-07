// Seed step: the Fleet board's own layout and Fleet lists order (migration 0045,
// spec 2026-12-01), demo room only.
//
// One active truck hidden by hand (unit 1039), board positions for the first
// three trucks by unit number (1031, 1032, 1033: 10, 20, 30), the last
// built-in trailer type ("Other") hidden in the forms, and three truck tags
// (migration 0053): Team on 1031 and 1032, Reefer on 1033 and 1035, Needs PM
// on 1031, 1034 and 1041.
//
// Written with the service key, idempotent and never overwriting: a row that
// exists (a layout someone changed through the screens) is kept as it is.
import { DEMO_ROOMS } from "../seed-data/foundation";
import { EQUIPMENT_TYPES } from "../../src/lib/trailers/model";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";

const HIDDEN_BY_HAND_UNIT = "1039";
const POSITIONED_UNITS = ["1031", "1032", "1033"] as const;

type TruckRow = { id: string; unit_number: string };

/** The demo tags, by name, with their colour and the trucks that carry them. */
const DEMO_TAGS = [
  { name: "Team", color: "blue", units: ["1031", "1032"] },
  { name: "Reefer", color: "teal", units: ["1033", "1035"] },
  { name: "Needs PM", color: "yellow", units: ["1031", "1034", "1041"] },
] as const;

/** Demo room: a hand-hidden truck, positions for three trucks, one hidden built-in trailer type, and three tags on some trucks. */
export async function seedBoardLayoutStep(ctx: SeedContext, foundation: Foundation): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id: org, name } = foundation.rooms[room.key];

  const trucks = must(
    await ctx.svc.from("trucks").select("id, unit_number").eq("organization_id", org).in("unit_number", [HIDDEN_BY_HAND_UNIT, ...POSITIONED_UNITS]).is("archived_at", null).order("unit_number"),
    `trucks of ${name}`,
  ) as TruckRow[];
  const idOf = new Map(trucks.map((t) => [t.unit_number, t.id]));

  const layout: { organization_id: string; truck_id: string; hidden: boolean | null; position: number | null }[] = [];
  POSITIONED_UNITS.forEach((unit, i) => {
    const id = idOf.get(unit);
    if (id) layout.push({ organization_id: org, truck_id: id, hidden: null, position: (i + 1) * 10 });
  });
  const hiddenId = idOf.get(HIDDEN_BY_HAND_UNIT);
  if (hiddenId) layout.push({ organization_id: org, truck_id: hiddenId, hidden: true, position: null });
  if (layout.length > 0) {
    const added = must(
      await ctx.svc.from("fleet_board_layout").upsert(layout, { onConflict: "organization_id,truck_id", ignoreDuplicates: true }).select("id"),
      `board layout of ${name}`,
    ) as { id: string }[];
    if (added.length > 0) ctx.created(`${added.length} board layout row${added.length === 1 ? "" : "s"} in ${name}`);
  }

  // The last built-in trailer type is hidden in the forms (the room's order of the list is kept as the presets' own).
  const hiddenPreset = EQUIPMENT_TYPES[EQUIPMENT_TYPES.length - 1].value;
  const entries = must(
    await ctx.svc
      .from("fleet_list_entries")
      .upsert([{ organization_id: org, kind: "trailer_type", entry: hiddenPreset, position: EQUIPMENT_TYPES.length, hidden: true }], { onConflict: "organization_id,kind,entry", ignoreDuplicates: true })
      .select("id"),
    `fleet list entries of ${name}`,
  ) as { id: string }[];
  if (entries.length > 0) ctx.created(`hidden trailer type "${hiddenPreset}" in ${name}`);

  // Tags: a live tag of the same name, whatever its case, is kept as it is (the live name index is partial, so no upsert).
  const liveTags = async (): Promise<{ id: string; name: string }[]> =>
    must(await ctx.svc.from("truck_tags").select("id, name").eq("organization_id", org).is("archived_at", null).order("name"), `truck tags of ${name}`) as { id: string; name: string }[];
  const before = await liveTags();
  const missing = DEMO_TAGS.filter((t) => !before.some((l) => l.name.toLowerCase() === t.name.toLowerCase()));
  if (missing.length > 0) {
    must(await ctx.svc.from("truck_tags").insert(missing.map((t) => ({ organization_id: org, name: t.name, color: t.color }))).select("id"), `truck tags of ${name}`);
    ctx.created(`${missing.length} truck tag${missing.length === 1 ? "" : "s"} in ${name}`);
  }
  const tagId = new Map((await liveTags()).map((t) => [t.name.toLowerCase(), t.id]));
  const units = [...new Set(DEMO_TAGS.flatMap((t) => [...t.units]))];
  const tagged = must(
    await ctx.svc.from("trucks").select("id, unit_number").eq("organization_id", org).in("unit_number", units).is("archived_at", null).order("unit_number"),
    `tagged trucks of ${name}`,
  ) as TruckRow[];
  const truckId = new Map(tagged.map((t) => [t.unit_number, t.id]));
  const links = DEMO_TAGS.flatMap((t) =>
    t.units.flatMap((unit) => {
      const truck = truckId.get(unit);
      const tag = tagId.get(t.name.toLowerCase());
      return truck && tag ? [{ organization_id: org, truck_id: truck, tag_id: tag }] : [];
    }),
  );
  if (links.length > 0) {
    // A link the screens removed (archived) is kept as it is: ignoreDuplicates never touches an existing row.
    const linked = must(
      await ctx.svc.from("truck_tag_links").upsert(links, { onConflict: "organization_id,truck_id,tag_id", ignoreDuplicates: true }).select("id"),
      `truck tag links of ${name}`,
    ) as { id: string }[];
    if (linked.length > 0) ctx.created(`${linked.length} truck tag link${linked.length === 1 ? "" : "s"} in ${name}`);
  }
}
