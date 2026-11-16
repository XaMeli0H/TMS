// Drivers and teams fix (from the Task 3 review): a failed read of the option
// lists while saving a driver or a team ends as the readable form state
// "save_failed" with the posted values, never as a thrown plain Error (which
// would land on the error boundary) and without writing anything.
const insertRecord = vi.fn();
const updateRecord = vi.fn();
let teamOptions: () => Promise<{ value: string; label: string }[]> = async () => [];
let memberOptions: () => Promise<{ value: string; label: string }[]> = async () => [];
let currentRow: { data: unknown; error: { code: string; message: string } | null } = { data: null, error: null };

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => ({ userId: "u1", organization: { id: "11111111-1111-4111-8111-111111111111" }, timezone: "America/Chicago" }) }));
vi.mock("@/lib/drivers/filters", () => ({ listTeamOptions: () => teamOptions() }));
vi.mock("@/lib/masterdata/member-options", () => ({ listMemberOptions: () => memberOptions() }));
vi.mock("@/lib/masterdata/mutate", () => ({ insertRecord: (...a: unknown[]) => insertRecord(...a), updateRecord: (...a: unknown[]) => updateRecord(...a), setArchived: vi.fn(), archiveError: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b = { select: () => b, eq: () => b, maybeSingle: async () => currentRow };
    return { from: () => b };
  },
}));

import { saveDriver } from "./drivers";
import { saveTeam } from "./teams";

const TEAM = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const ROW = "44444444-4444-4444-8444-444444444444";
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set("room_id", "11111111-1111-4111-8111-111111111111");
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const driver = (extra: Record<string, string> = {}) =>
  form({ driver_number: "D-107", first_name: "Ray", last_name: "Okafor", status: "active", driver_type: "company", ...extra });
const readFailure = async (): Promise<never> => {
  throw new Error("readAll failed at rows 0-499: connection reset");
};

beforeEach(() => {
  insertRecord.mockClear();
  updateRecord.mockClear();
  teamOptions = async () => [];
  memberOptions = async () => [];
  currentRow = { data: null, error: null };
});

describe("saveDriver when an option list cannot be read", () => {
  it("the team options read fails: save_failed with the posted values, nothing written", async () => {
    teamOptions = readFailure;
    const res = await saveDriver({}, driver({ team_id: TEAM }));
    expect(res).toMatchObject({ error: "save_failed", values: { driver_number: "D-107", team_id: TEAM } });
    expect(insertRecord).not.toHaveBeenCalled();
  });

  it("the member options read fails: save_failed with the posted values, nothing written", async () => {
    memberOptions = readFailure;
    const res = await saveDriver({}, driver({ fleet_manager_member_id: MEMBER }));
    expect(res).toMatchObject({ error: "save_failed", values: { fleet_manager_member_id: MEMBER } });
    expect(insertRecord).not.toHaveBeenCalled();
  });

  it("the edit's current-reference read fails: save_failed, nothing written", async () => {
    currentRow = { data: null, error: { code: "08006", message: "connection lost" } };
    const res = await saveDriver({}, driver({ id: ROW, updated_at: "2026-11-14T10:00:00Z", team_id: TEAM }));
    expect(res).toMatchObject({ error: "save_failed", values: { team_id: TEAM } });
    expect(updateRecord).not.toHaveBeenCalled();
  });
});

describe("saveTeam when the member options cannot be read", () => {
  it("save_failed with the posted values, nothing written", async () => {
    memberOptions = readFailure;
    const res = await saveTeam({}, form({ name: "Team North", manager_member_id: MEMBER }));
    expect(res).toMatchObject({ error: "save_failed", values: { name: "Team North", manager_member_id: MEMBER } });
    expect(insertRecord).not.toHaveBeenCalled();
  });

  it("the edit's current-manager read fails: save_failed, nothing written", async () => {
    currentRow = { data: null, error: { code: "08006", message: "connection lost" } };
    const res = await saveTeam({}, form({ id: ROW, updated_at: "2026-11-14T10:00:00Z", name: "Team North", manager_member_id: MEMBER }));
    expect(res).toMatchObject({ error: "save_failed" });
    expect(updateRecord).not.toHaveBeenCalled();
  });
});
