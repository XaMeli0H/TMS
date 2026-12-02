// roomFleetPickOptions: the trailer form's and the trailers list's options, and the room's live
// yards (0041) read beside the fleet lists for a session that may view Places in the room.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const yardOptions = vi.fn();
let session: unknown = null;
/** How many yard reads had started when the fleet lists' read was awaited. */
let yardReadsAtFleetRead = -1;

vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));
vi.mock("@/lib/zones/queries", () => ({ roomYardOptions: (...a: unknown[]) => yardOptions(...a) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "range"]) b[m] = () => b;
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => {
        yardReadsAtFleetRead = yardOptions.mock.calls.length;
        const data = table === "fleet_list_entries" ? [] : [
          { id: "t1", organization_id: ROOM, kind: "trailer_type", label: "Curtain side", archived_at: null },
          { id: "o1", organization_id: ROOM, kind: "ownership", label: "Lease to own", archived_at: null },
          { id: "o2", organization_id: ROOM, kind: "ownership", label: "Old lease", archived_at: "2026-11-01T00:00:00Z" },
        ];
        return Promise.resolve({ data, error: null }).then(ok, bad);
      };
      return b;
    },
  }),
}));

import { roomFleetPickOptions } from "./queries";

const member = (moduleAccess: Record<string, string>, room = ROOM) => ({
  isPlatformAdmin: false,
  organization: { id: room, enabled_modules: ["trailers", "places"] },
  member: { is_active: true, is_owner: false, module_access: moduleAccess },
});

beforeEach(() => {
  yardOptions.mockReset();
  yardReadsAtFleetRead = -1;
});

describe("roomFleetPickOptions", () => {
  it("with Places view: the room's live yards beside its trailer types and ownership names, read alongside them", async () => {
    session = member({ trailers: "view", places: "view" });
    yardOptions.mockResolvedValue([{ id: "y1", label: "Demo Carrier Yard", archived: false }]);
    expect(await roomFleetPickOptions(ROOM)).toEqual({
      trailerTypes: [{ id: "t1", label: "Curtain side", archived: false }],
      ownership: [
        { id: "o1", label: "Lease to own", archived: false },
        { id: "o2", label: "Old lease", archived: true },
      ],
      trailerTypeLayout: [],
      ownershipLayout: [],
      yards: [{ id: "y1", label: "Demo Carrier Yard", archived: false }],
      homeYard: true,
    });
    expect(yardOptions).toHaveBeenCalledWith(ROOM);
    // Not one after the other: the yards' read had started before the fleet lists' read was awaited.
    expect(yardReadsAtFleetRead).toBe(1);
  });

  it("without Places view in this room no yards and no read: a platform admin in a room with Places switched off too", async () => {
    for (const [who, s] of [
      // RLS gives a platform admin every room's places; the room's own members do not see them here.
      ["platform admin, Places off", { isPlatformAdmin: true, organization: { id: ROOM, enabled_modules: ["trailers"] }, member: null }],
      ["member without Places", member({ trailers: "edit" })],
      ["session in another room", member({ trailers: "view", places: "view" }, OTHER_ROOM)],
      ["no session", null],
    ] as const) {
      session = s;
      const r = await roomFleetPickOptions(ROOM);
      expect(r.yards, who).toEqual([]);
      expect(r.homeYard, who).toBe(false);
      expect(r.ownership, who).toHaveLength(2);
    }
    expect(yardOptions).not.toHaveBeenCalled();
  });
});
