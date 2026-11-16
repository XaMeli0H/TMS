// Decision 9: a room's owner renaming their company in Settings › Company is
// never checked against other rooms (a refusal would reveal that the name is
// taken). updateOrganization reads no other room and writes the name as typed,
// even when another live room has it.
const ROOM = "00000000-0000-4000-8000-0000000000aa";
const V1 = "2026-11-14T12:00:00.123456+00:00";

const reads: string[] = [];
const updates: Record<string, unknown>[] = [];

function from(table: string) {
  const b: Record<string, unknown> = {};
  b.select = (cols: string) => {
    reads.push(`${table}:${cols}`);
    return b;
  };
  for (const m of ["eq", "is", "order", "range", "ilike"]) b[m] = () => b;
  b.update = (p: Record<string, unknown>) => {
    updates.push(p);
    return b;
  };
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: ROOM }], error: null }).then(ok);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
const adminClient = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient() }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({
    userId: "u1",
    isPlatformAdmin: false,
    member: { id: "m1", is_owner: true, is_active: true, module_access: {} },
    organization: { id: ROOM, name: "North Freight", timezone: "America/Chicago", enabled_modules: ["loads"], updated_at: V1 },
    timezone: "America/Chicago",
  }),
}));

import { updateOrganization } from "./organization";

describe("updateOrganization: the owner's rename (decision 9)", () => {
  it("is saved as typed and never checked against other rooms' names", async () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ room_id: ROOM, name: "South Haul", timezone: "America/Chicago", updated_at: V1 })) f.set(k, v);
    // "South Haul" may well be another live room's name: nothing here may look.
    expect(await updateOrganization(undefined, f)).toEqual({ saved: true });
    expect(updates).toEqual([{ name: "South Haul" }]);
    expect(reads).toEqual(["organizations:id"]);
    expect(adminClient).not.toHaveBeenCalled();
  });
});
