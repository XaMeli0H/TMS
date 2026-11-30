// The seed step that sets home yards: only a trailer without one, only a live yard of the room, never an overwrite.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO_MASTER_DATA, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { seedHomeYards } from "../../../scripts/seed-steps/master-data";

type Row = Record<string, unknown>;

/** A tiny in-memory client: select / update with eq, is, in filters, as far as the step uses them. */
function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  const from = (table: string) => {
    let patch: Row | null = null;
    const filters: ((r: Row) => boolean)[] = [];
    const q = {
      select: () => q,
      update: (p: Row) => ((patch = p), q),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
      then: (ok: (v: unknown) => unknown) => {
        const hit = tables[table].filter((r) => filters.every((f) => f(r)));
        if (patch) for (const r of hit) Object.assign(r, patch);
        return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null }).then(ok);
      },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const ORG = "org-1";
const data: SeedMasterData = { ...DEMO_MASTER_DATA, trailers: DEMO_MASTER_DATA.trailers.filter((t) => ["27730", "27734"].includes(t.unit_number)) };
const place = (id: string, name: string, zone_kind: string | null, archived_at: string | null = null): Row => ({ id, name, zone_kind, archived_at, organization_id: ORG });
const trailer = (unit: string, home: string | null): Row => ({ id: `t-${unit}`, unit_number: unit, home_place_id: home, organization_id: ORG });

describe("seedHomeYards", () => {
  it("sets the home yard where there is none and the place is a live yard", async () => {
    const t = { places: [place("y1", "Demo Carrier Yard", "yard"), place("y2", "Demo Carrier Yard FL", "yard")], trailers: [trailer("27730", null), trailer("27734", null)] };
    expect(await seedHomeYards(fakeClient(t), ORG, data)).toBe(2);
    expect(t.trailers.map((r) => r.home_place_id)).toEqual(["y1", "y2"]);
    expect(await seedHomeYards(fakeClient(t), ORG, data)).toBe(0);
  });

  it("skips a trailer that already has a home yard", async () => {
    const t = { places: [place("y1", "Demo Carrier Yard", "yard"), place("y2", "Demo Carrier Yard FL", "yard")], trailers: [trailer("27730", "other"), trailer("27734", null)] };
    expect(await seedHomeYards(fakeClient(t), ORG, data)).toBe(1);
    expect(t.trailers.map((r) => r.home_place_id)).toEqual(["other", "y2"]);
  });

  it("skips a trailer whose place is not a live yard, or is missing", async () => {
    const t = { places: [place("y1", "Demo Carrier Yard", "shop"), place("y2", "Demo Carrier Yard FL", "yard", "2026-01-01")], trailers: [trailer("27730", null), trailer("27734", null)] };
    expect(await seedHomeYards(fakeClient(t), ORG, data)).toBe(0);
    expect(t.trailers.map((r) => r.home_place_id)).toEqual([null, null]);
    expect(await seedHomeYards(fakeClient({ places: [], trailers: t.trailers }), ORG, data)).toBe(0);
  });
});
