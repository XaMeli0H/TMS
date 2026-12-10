// The picker readers against a mocked client: every read is bound to the room and to
// live/open rows, ordered, paged, mapped to the dialogs' option shapes; an error throws.
import { listDriverOptions, listTrailerOptions, listTruckOptions } from "./hook-options";
import type { SupabaseClient } from "@supabase/supabase-js";

const ROOM = "11111111-1111-4111-8111-111111111111";
type Result = { data: unknown; error: { code?: string; message: string } | null };

function client(results: Record<string, Result>) {
  const calls: [string, string, ...unknown[]][] = [];
  const supabase = {
    from: (t: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "is", "order", "range"]) {
        b[m] = (...a: unknown[]) => {
          calls.push([t, m, ...a]);
          return b;
        };
      }
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(results[t] ?? { data: [], error: null }).then(ok, bad);
      calls.push([t, "from"]);
      return b;
    },
  } as unknown as SupabaseClient;
  return { supabase, calls };
}
const on = (calls: [string, string, ...unknown[]][], t: string) => calls.filter((c) => c[0] === t).map((c) => c.slice(1));
const ok = (data: unknown): Result => ({ data, error: null });
const lost: Result = { data: null, error: { code: "08006", message: "lost" } };

describe("listTrailerOptions", () => {
  it("reads live trailers and open hooks of the room in order, and maps hookedTo", async () => {
    const { supabase, calls } = client({
      trailers: ok([
        { id: "tr1", unit_number: "T-1", status: "active" },
        { id: "tr2", unit_number: "T-2", status: "out_of_service" },
      ]),
      truck_trailer_hooks: ok([{ truck_id: "k1", trailer_id: "tr1", trucks: { unit_number: "1041" } }]),
    });
    expect(await listTrailerOptions(supabase, ROOM)).toEqual([
      { id: "tr1", unit_number: "T-1", status: "active", hookedTo: { truckId: "k1", unitNumber: "1041" } },
      { id: "tr2", unit_number: "T-2", status: "out_of_service", hookedTo: null },
    ]);
    const t = on(calls, "trailers");
    expect(t).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "archived_at", null], ["order", "unit_number"], ["order", "id"]]));
    expect(t.some((c) => c[0] === "range")).toBe(true);
    const h = on(calls, "truck_trailer_hooks");
    expect(h).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "ended_at", null], ["order", "id"]]));
  });

  it("throws on a read error", async () => {
    const { supabase } = client({ trailers: lost });
    await expect(listTrailerOptions(supabase, ROOM)).rejects.toThrow();
  });
});

describe("listTruckOptions", () => {
  it("reads live trucks and open hooks of the room and maps trailer", async () => {
    const { supabase, calls } = client({
      trucks: ok([
        { id: "k1", unit_number: "1041", status: "active" },
        { id: "k2", unit_number: "1042", status: "active" },
      ]),
      truck_trailer_hooks: ok([{ truck_id: "k1", trailer_id: "tr1", trailers: [{ unit_number: "T-1" }] }]),
    });
    expect(await listTruckOptions(supabase, ROOM)).toEqual([
      { id: "k1", unit_number: "1041", status: "active", trailer: { id: "tr1", unitNumber: "T-1" } },
      { id: "k2", unit_number: "1042", status: "active", trailer: null },
    ]);
    expect(on(calls, "trucks")).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "archived_at", null], ["order", "unit_number"], ["order", "id"]]));
    expect(on(calls, "truck_trailer_hooks")).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "ended_at", null]]));
  });

  it("throws on a hooks read error", async () => {
    const { supabase } = client({ trucks: ok([]), truck_trailer_hooks: lost });
    await expect(listTruckOptions(supabase, ROOM)).rejects.toThrow();
  });
});

describe("listDriverOptions", () => {
  it("excludes terminated and archived by the query, orders by name", async () => {
    const { supabase, calls } = client({});
    await listDriverOptions(supabase, ROOM);
    expect(on(calls, "drivers")).toEqual(
      expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "archived_at", null], ["neq", "status", "terminated"], ["order", "last_name"], ["order", "first_name"], ["order", "id"]]),
    );
    expect(on(calls, "equipment_assignments")).toEqual(
      expect.arrayContaining([["eq", "organization_id", ROOM], ["eq", "asset_type", "truck"], ["is", "ended_at", null]]),
    );
    expect(on(calls, "truck_trailer_hooks")).toEqual(expect.arrayContaining([["eq", "organization_id", ROOM], ["is", "ended_at", null]]));
  });

  it("maps a driver on a truck (primary or co) with its trailer, and one without a truck", async () => {
    const { supabase } = client({
      drivers: ok([
        { id: "d1", first_name: "Ann", last_name: "Lee", status: "active" },
        { id: "d2", first_name: "Bob", last_name: "Lee", status: "active" },
        { id: "d3", first_name: "Cy", last_name: "Moe", status: "on_leave" },
      ]),
      equipment_assignments: ok([
        { driver_id: "d1", truck_id: "k1", seat: "primary", trucks: { unit_number: "1041" } },
        { driver_id: "d2", truck_id: "k1", seat: "co", trucks: { unit_number: "1041" } },
      ]),
      truck_trailer_hooks: ok([{ truck_id: "k1", trailer_id: "tr1", trailers: { unit_number: "T-1" } }]),
    });
    expect(await listDriverOptions(supabase, ROOM)).toEqual([
      { id: "d1", name: "Ann Lee", status: "active", truckId: "k1", truckUnit: "1041", truckTrailerUnit: "T-1", truckTrailerId: "tr1" },
      { id: "d2", name: "Bob Lee", status: "active", truckId: "k1", truckUnit: "1041", truckTrailerUnit: "T-1", truckTrailerId: "tr1" },
      { id: "d3", name: "Cy Moe", status: "on_leave", truckId: null, truckUnit: null, truckTrailerUnit: null, truckTrailerId: null },
    ]);
  });

  it("gives a null trailer unit for a truck without a hook, and throws on a read error", async () => {
    const a = client({
      drivers: ok([{ id: "d1", first_name: "Ann", last_name: "Lee", status: "active" }]),
      equipment_assignments: ok([{ driver_id: "d1", truck_id: "k1", seat: "primary", trucks: { unit_number: "1041" } }]),
    });
    expect((await listDriverOptions(a.supabase, ROOM))[0]).toMatchObject({ truckUnit: "1041", truckTrailerUnit: null, truckTrailerId: null });
    const b = client({ drivers: lost });
    await expect(listDriverOptions(b.supabase, ROOM)).rejects.toThrow();
  });
});
