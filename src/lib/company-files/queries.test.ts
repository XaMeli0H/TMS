// Reads of the Files section: every one is bound to the room and to the folders the caller may see, live rows only, explicit order.
const ROOM = "11111111-1111-4111-8111-111111111111";
const ID = "55555555-5555-4555-8555-555555555555";
type Call = [string, ...unknown[]];
let calls: Call[] = [];
let result: { data: unknown; error: unknown; count?: number | null } = { data: [], error: null, count: 0 };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "or", "order", "range", "limit"]) b[m] = (...a: unknown[]) => (calls.push([m, ...a]), b);
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
    return {
      from: (t: string) => (calls.push(["from", t]), b),
      rpc: async (n: string, a: unknown) => (calls.push(["rpc", n, a]), result),
    };
  },
}));

import { listCompanyCategories, listCompanyFiles, listCompanyFolderOrder, listRecordCompanyFiles, companyFilesUsage } from "./queries";

beforeEach(() => {
  calls = [];
  result = { data: [], error: null, count: 0 };
});

const has = (...c: Call) => expect(calls).toContainEqual(c);

describe("listCompanyFiles", () => {
  it("filters the room, the folders, live rows, and pages with an order ending in the id", async () => {
    result = { data: [{ id: ID }], error: null, count: 51 };
    const res = await listCompanyFiles(ROOM, ["ifta"], { category: ID, q: "", page: 1 });
    expect(res).toEqual({ rows: [{ id: ID }], total: 51, page: 1 });
    has("from", "company_file_list");
    has("eq", "organization_id", ROOM);
    has("in", "folder_key", ["ifta"]);
    has("eq", "category_id", ID);
    has("is", "archived_at", null);
    has("range", 0, 49);
    expect(calls.filter((c) => c[0] === "order").at(-1)?.[1]).toBe("id");
  });
  it("searches the name, the category and the linked record", async () => {
    await listCompanyFiles(ROOM, ["ifta"], { category: null, q: "ab", page: 1 });
    has("or", 'name.ilike."%ab%",category_name.ilike."%ab%",link_label.ilike."%ab%"');
  });
  it("no folders reads nothing; a failed read throws", async () => {
    expect(await listCompanyFiles(ROOM, [], { category: null, q: "", page: 1 })).toEqual({ rows: [], total: 0, page: 1 });
    expect(calls).toEqual([]);
    result = { data: null, error: { message: "boom" }, count: null };
    await expect(listCompanyFiles(ROOM, ["ifta"], { category: null, q: "", page: 1 })).rejects.toThrow();
  });
});

describe("the other reads", () => {
  it("categories and folder order are the room's", async () => {
    await listCompanyCategories(ROOM, ["ifta"]);
    has("eq", "organization_id", ROOM);
    has("in", "folder_key", ["ifta"]);
    has("is", "archived_at", null);
    calls = [];
    await listCompanyFolderOrder(ROOM);
    has("from", "company_folders");
    has("eq", "organization_id", ROOM);
  });
  it("a record's files: its link, the room, the visible folders", async () => {
    await listRecordCompanyFiles(ROOM, ["ifta"], { type: "truck", id: ID });
    has("eq", "organization_id", ROOM);
    has("eq", "link_type", "truck");
    has("eq", "link_id", ID);
    has("in", "folder_key", ["ifta"]);
    has("is", "archived_at", null);
  });
  it("usage is the room's; a failure is no number", async () => {
    result = { data: 2048, error: null };
    expect(await companyFilesUsage(ROOM)).toBe(2048);
    has("rpc", "company_files_usage", { p_org: ROOM });
    result = { data: null, error: { message: "x" } };
    expect(await companyFilesUsage(ROOM)).toBeNull();
  });
});
