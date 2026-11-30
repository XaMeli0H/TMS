// Zones (0041): saveTrailer and the trailer's home yard. The real master-data writes run
// against a small in-memory stand-in for the Supabase client that applies equality
// filters the way PostgREST does; `placesHidden` stands for places RLS without Places view.
import { formValues } from "@/lib/masterdata/form";

type Row = Record<string, unknown>;
type Filter = ["eq" | "is", string, unknown];

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333333";
const NEW_ID = "55555555-5555-4555-8555-555555555555";
const YARD_A = "aaaaaaaa-0000-4000-8000-000000000001";
const YARD_B = "aaaaaaaa-0000-4000-8000-000000000002";
const OLD_YARD = "aaaaaaaa-0000-4000-8000-000000000003";
const SHOP = "aaaaaaaa-0000-4000-8000-000000000004";
const FOREIGN_YARD = "aaaaaaaa-0000-4000-8000-000000000005";
const V1 = "2026-11-30T12:00:00.123456+00:00";
const V2 = "2026-11-30T12:05:00.654321+00:00";

const tables: Record<string, Row[]> = {};
const reads: { table: string; columns: string; filters: Filter[] }[] = [];
const writes: { table: string; op: "insert" | "update"; values: Row }[] = [];
/** Tables whose reads fail with a database error. */
const failing = new Set<string>();
/** Places RLS for a member without Places view: no place is readable. */
let placesHidden = false;

function from(table: string) {
  const filters: Filter[] = [];
  let columns = "*";
  let write: { op: "insert" | "update"; values: Row } | null = null;
  const run = (): { data: Row[] | null; error: { code: string; message: string } | null } => {
    if (write?.op === "insert") {
      const row = { id: NEW_ID, updated_at: V2, ...write.values };
      (tables[table] ??= []).push(row);
      writes.push({ table, ...write });
      return { data: [row], error: null };
    }
    if (!write) {
      reads.push({ table, columns, filters: [...filters] });
      if (failing.has(table)) return { data: null, error: { code: "XX000", message: "read failed" } };
    }
    const visible = table === "places" && placesHidden ? [] : (tables[table] ?? []);
    const hit = visible.filter((r) => filters.every(([, k, v]) => r[k] === v));
    if (write) {
      writes.push({ table, ...write });
      for (const r of hit) Object.assign(r, write.values, { updated_at: V2 });
    }
    return { data: hit.map((r) => ({ ...r })), error: null };
  };
  const one = async () => {
    const r = run();
    return { data: r.data?.[0] ?? null, error: r.error };
  };
  const b: Record<string, unknown> = {};
  b.select = (c: string) => (write ? b : ((columns = c), b));
  b.eq = (k: string, v: unknown) => (filters.push(["eq", k, v]), b);
  b.is = (k: string, v: unknown) => (filters.push(["is", k, v]), b);
  b.insert = (v: Row) => ((write = { op: "insert", values: v }), b);
  b.update = (v: Row) => ((write = { op: "update", values: v }), b);
  b.maybeSingle = one;
  b.single = one;
  b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad);
  return b;
}

/** A member of the room with trailers edit and, unless `places` is false, Places view. */
const memberSession = (places = true) => ({
  userId: "u1",
  isPlatformAdmin: false,
  organization: { id: ROOM, enabled_modules: ["trailers", "places"] },
  member: { is_active: true, is_owner: false, module_access: places ? { trailers: "edit", places: "view" } : { trailers: "edit" } },
  timezone: "America/Chicago",
});
/** A platform admin in a room with Places switched off: RLS would still show him its places. */
const adminWithoutPlaces = { userId: "u9", isPlatformAdmin: true, organization: { id: ROOM, enabled_modules: ["trailers"] }, member: null, timezone: "America/Chicago" };
let session: object = memberSession();

const redirect = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (...a: unknown[]) => redirect(...a) }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => session }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));

import { saveTrailer } from "./trailers";

const place = (id: string, name: string, zone_kind: string | null, extra: Row = {}): Row => ({ id, organization_id: ROOM, name, zone_kind, archived_at: null, ...extra });

beforeEach(() => {
  reads.length = 0;
  writes.length = 0;
  failing.clear();
  placesHidden = false;
  session = memberSession();
  redirect.mockClear();
  tables.places = [
    place(YARD_A, "Demo Carrier Yard", "yard"),
    place(YARD_B, "Yard FL", "yard"),
    place(OLD_YARD, "Old Yard", "yard", { archived_at: V1 }),
    place(SHOP, "Joliet Shop", "shop"),
    place(FOREIGN_YARD, "Another room's yard", "yard", { organization_id: OTHER_ROOM }),
  ];
  // The trailer as parseTrailerForm gives the base form below, with Demo Carrier Yard as its home yard.
  tables.trailers = [
    {
      id: T1,
      organization_id: ROOM,
      unit_number: "27734",
      status: "active",
      equipment_type: "dry_van",
      equipment_type_option_id: null,
      vin: null,
      make: null,
      year: null,
      plate_number: null,
      plate_state: null,
      ownership: "owned",
      ownership_option_id: null,
      vendor: null,
      length_ft: null,
      annual_inspection_expires_on: null,
      registration_expires_on: null,
      registration_no_expiry: false,
      notes: null,
      home_place_id: YARD_A,
      archived_at: null,
      created_at: V1,
      updated_at: V1,
    },
  ];
});

/** The trailer form as posted: an edit of T1 unless `edit` is false; `fields` are added to the base fields. */
function trailerForm(fields: Record<string, string>, { edit = true } = {}) {
  const f = new FormData();
  f.set("room_id", ROOM);
  if (edit) {
    f.set("id", T1);
    f.set("updated_at", V1);
  }
  for (const [k, v] of Object.entries({ unit_number: "27734", status: "active", equipment_type: "dry_van", ownership: "owned", ...fields })) f.set(k, v);
  return f;
}

const placeReads = () => reads.filter((r) => r.table === "places");

describe("saveTrailer: the home yard (0041)", () => {
  it("keeps the stored home yard when the field is not posted", async () => {
    expect(await saveTrailer({}, trailerForm({ make: "Utility" }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "update", values: { make: "Utility" } }]);
    expect(tables.trailers[0].home_place_id).toBe(YARD_A);
    expect(placeReads()).toEqual([]);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("writes a posted live yard of the room, checked by one room-bound read of places", async () => {
    expect(await saveTrailer({}, trailerForm({ home_place_id: YARD_B.toUpperCase() }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "update", values: { home_place_id: YARD_B } }]);
    expect(placeReads()).toEqual([
      {
        table: "places",
        columns: "id",
        filters: [
          ["eq", "organization_id", ROOM],
          ["eq", "id", YARD_B],
          ["eq", "zone_kind", "yard"],
          ["is", "archived_at", null],
        ],
      },
    ]);
  });

  it("None clears the home yard without reading places", async () => {
    expect(await saveTrailer({}, trailerForm({ home_place_id: "" }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "update", values: { home_place_id: null } }]);
    expect(placeReads()).toEqual([]);
  });

  it("refuses an id that is not a live yard of the room and not the stored value", async () => {
    for (const id of [SHOP, OLD_YARD, FOREIGN_YARD]) {
      const r = await saveTrailer({}, trailerForm({ home_place_id: id }));
      expect(r?.fieldErrors, id).toEqual({ home_place_id: "home_yard_invalid" });
      expect(r?.values?.home_place_id, id).toBe(id);
    }
    expect(writes).toEqual([]);
    // The stored value is read in the active room only.
    expect(reads.filter((r) => r.table === "trailers")[0]).toEqual({
      table: "trailers",
      columns: "home_place_id",
      filters: [
        ["eq", "organization_id", ROOM],
        ["eq", "id", T1],
      ],
    });
  });

  it("accepts the stored value posted again, though the yard was archived since", async () => {
    tables.trailers[0].home_place_id = OLD_YARD;
    expect(await saveTrailer({}, trailerForm({ home_place_id: OLD_YARD, make: "Utility" }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "update", values: { make: "Utility" } }]);
    expect(tables.trailers[0].home_place_id).toBe(OLD_YARD);
  });

  it("refuses an id the places read does not return (places RLS is the backstop)", async () => {
    placesHidden = true;
    const r = await saveTrailer({}, trailerForm({ home_place_id: YARD_B }));
    expect(r?.fieldErrors).toEqual({ home_place_id: "home_yard_invalid" });
    expect(writes).toEqual([]);
  });

  it("without Places view (a platform admin in a room with Places switched off too) a posted yard is refused without any read", async () => {
    for (const [who, s] of [
      ["platform admin, Places off", adminWithoutPlaces],
      ["member without Places", memberSession(false)],
    ] as const) {
      session = s;
      reads.length = 0;
      const r = await saveTrailer({}, trailerForm({ home_place_id: YARD_B }));
      expect(r?.fieldErrors, who).toEqual({ home_place_id: "home_yard_invalid" });
      // The stored value posted again is refused the same way: the field is not for this session.
      expect((await saveTrailer({}, trailerForm({ home_place_id: YARD_A })))?.fieldErrors, who).toEqual({ home_place_id: "home_yard_invalid" });
      expect(reads, who).toEqual([]);
    }
    expect(writes).toEqual([]);
    // A save without the field (the form has none for him) goes through and keeps the home yard.
    session = adminWithoutPlaces;
    expect(await saveTrailer({}, trailerForm({ make: "Utility" }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "update", values: { make: "Utility" } }]);
    expect(tables.trailers[0].home_place_id).toBe(YARD_A);
  });

  it("without Places view any posted home yard is refused before any read, None and a malformed value included", async () => {
    for (const [who, s] of [
      ["platform admin, Places off", adminWithoutPlaces],
      ["member without Places", memberSession(false)],
    ] as const) {
      session = s;
      for (const value of ["", "  ", "abc"]) {
        reads.length = 0;
        const form = trailerForm({ home_place_id: value });
        // A crafted post: the form has no Home yard field for this session, so None must not clear the yard.
        expect(await saveTrailer({}, form), `${who}: "${value}"`).toEqual({ fieldErrors: { home_place_id: "home_yard_invalid" }, values: formValues(form) });
        expect(reads, `${who}: "${value}"`).toEqual([]);
      }
    }
    expect(writes).toEqual([]);
    expect(tables.trailers[0].home_place_id).toBe(YARD_A);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("a new trailer gets a live yard; any other id is refused without reading trailers", async () => {
    const r = await saveTrailer({}, trailerForm({ unit_number: "27735", home_place_id: OLD_YARD }, { edit: false }));
    expect(r?.fieldErrors).toEqual({ home_place_id: "home_yard_invalid" });
    expect(reads.filter((x) => x.table === "trailers")).toEqual([]);
    expect(await saveTrailer({}, trailerForm({ unit_number: "27735", home_place_id: YARD_A }, { edit: false }))).toBeUndefined();
    expect(writes).toEqual([{ table: "trailers", op: "insert", values: expect.objectContaining({ organization_id: ROOM, unit_number: "27735", home_place_id: YARD_A }) }]);
  });

  it("a malformed value is the field's error; a failed read is save_failed with the posted values", async () => {
    expect((await saveTrailer({}, trailerForm({ home_place_id: "abc" })))?.fieldErrors).toEqual({ home_place_id: "invalid" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // The yard read fails; or the yard read finds nothing and the read of the stored value fails.
      for (const [table, id] of [
        ["places", YARD_B],
        ["trailers", SHOP],
      ]) {
        failing.clear();
        failing.add(table);
        const form = trailerForm({ home_place_id: id });
        expect(await saveTrailer({}, form), table).toEqual({ error: "save_failed", values: formValues(form) });
      }
      expect(writes).toEqual([]);
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
