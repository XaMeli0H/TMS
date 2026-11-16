// ACC-5: the Safety forms report every field error in one pass. A paper
// already on file, an owner or crew member the form did not offer and an
// unknown load number come back together with the form's own field errors
// (a date out of range, a missing description), not one save later.
const ROOM = "11111111-1111-4111-8111-111111111111";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const OTHER = "66666666-6666-4666-8666-666666666666";

let duplicateRows: unknown[] = [];
const writes: string[] = [];

function builder() {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "neq", "limit"]) b[m] = () => b;
  b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve({ data: duplicateRows, error: null }).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({ userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["safety"] }, member: { id: "m1" }, timezone: "America/Chicago" }),
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async () => {} }));
vi.mock("@/lib/format/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/format/datetime")>()), todayIn: () => "2026-11-16" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => builder() }) }));
vi.mock("@/lib/masterdata/mutate", () => ({
  insertRecord: async () => {
    writes.push("insert");
    return { ok: true, id: "x" };
  },
  updateRecord: async () => {
    writes.push("update");
    return { ok: true, id: "x" };
  },
  setArchived: async () => ({ ok: true }),
  archiveError: () => new Error("archive"),
}));
vi.mock("@/lib/safety/queries", () => ({
  listCrewOptions: async () => ({ drivers: [{ value: DRIVER, label: "Ray Okafor" }], trucks: [], trailers: [] }),
  getComplianceItem: async () => null,
  getAccident: async () => null,
  findLoadByNumber: async () => null,
}));

import { saveAccident, saveComplianceItem } from "./safety";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};

beforeEach(() => {
  duplicateRows = [];
  writes.length = 0;
});

describe("saveComplianceItem (ACC-5)", () => {
  it("says the paper is on file together with the date's error", async () => {
    duplicateRows = [{ id: "dup" }];
    const r = await saveComplianceItem({}, form({ owner: `driver:${DRIVER}`, kind: "mvr", expires_on: "1900-01-01" }));
    expect(r.fieldErrors).toEqual({ kind: "paper_on_file", expires_on: "date_out_of_range:1990-01-01:2056-11-16" });
    expect(writes).toEqual([]);
  });

  it("says an owner the form did not offer together with a missing date", async () => {
    const r = await saveComplianceItem({}, form({ owner: `driver:${OTHER}`, kind: "mvr", expires_on: "" }));
    expect(r.fieldErrors).toEqual({ owner: "invalid_choice", expires_on: "required" });
  });
});

describe("saveAccident (ACC-5)", () => {
  it("says the load number is unknown and the driver not offered together with a missing description", async () => {
    const r = await saveAccident(
      {},
      form({ occurred_at: "2026-11-14T06:30", description: " ", severity: "minor", preventable: "undetermined", load_number: "2611-99999", driver_id: OTHER }),
    );
    expect(r.fieldErrors).toEqual({ description: "required", load_number: "load_number_unknown", driver_id: "invalid_choice" });
    expect(writes).toEqual([]);
  });
});
