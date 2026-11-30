// The view route: any signed-in user with a room, the active room's live file only (RLS hides what the user's rights
// do not reach), then a redirect to a 60-second signed address. Anything else is a plain 404.
const ROOM = "11111111-1111-4111-8111-111111111111";
const FILE = "66666666-6666-4666-8666-666666666666";
const PATH = `${ROOM}/truck/55555555-5555-4555-8555-555555555555/77777777-7777-4777-8777-777777777777.pdf`;

const guard = vi.fn();
let session: { organization: { id: string } | null } = { organization: { id: ROOM } };
vi.mock("@/lib/auth/guards", () => ({ requireSession: async () => (guard(), session) }));
let row: { data: unknown; error: unknown } = { data: null, error: null };
const tables: string[] = [];
const eqCalls: [string, unknown][] = [];
const isCalls: [string, unknown][] = [];
const signCalls: [string, string, number][] = [];
let signResult: { data: unknown; error: unknown } = { data: { signedUrl: "http://storage.test/object/sign/x?token=t" }, error: null };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (k: string, v: unknown) => (eqCalls.push([k, v]), b);
    b.is = (k: string, v: unknown) => (isCalls.push([k, v]), b);
    b.maybeSingle = async () => row;
    return {
      from: (t: string) => (tables.push(t), b),
      storage: { from: (bucket: string) => ({ createSignedUrl: async (p: string, s: number) => (signCalls.push([bucket, p, s]), signResult) }) },
    };
  },
}));

import { GET } from "./route";

const call = (id: string) => GET(new Request(`http://localhost/files/${id}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  guard.mockClear();
  tables.length = 0;
  eqCalls.length = 0;
  isCalls.length = 0;
  signCalls.length = 0;
  session = { organization: { id: ROOM } };
  row = { data: { file_path: PATH }, error: null };
  signResult = { data: { signedUrl: "http://storage.test/object/sign/x?token=t" }, error: null };
});

describe("GET /files/[id]", () => {
  it("guards with a session, reads the active room's live file and redirects to a 60-second address", async () => {
    const res = await call(FILE);
    expect(guard).toHaveBeenCalled();
    expect(tables).toEqual(["room_file_list"]);
    expect(eqCalls).toEqual([["organization_id", ROOM], ["id", FILE]]);
    expect(isCalls).toEqual([["archived_at", null]]);
    expect(signCalls).toEqual([["room-files", PATH, 60]]);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://storage.test/object/sign/x?token=t");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is a plain 404 for a malformed id, a row the user's read does not return (another room, no rights, archived), a failed read and a failed signature", async () => {
    expect((await call("nope")).status).toBe(404);
    row = { data: null, error: null };
    const res = await call(FILE);
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
    row = { data: null, error: { message: "boom" } };
    expect((await call(FILE)).status).toBe(404);
    row = { data: { file_path: PATH }, error: null };
    signResult = { data: null, error: { message: "Object not found" } };
    expect((await call(FILE)).status).toBe(404);
  });

  it("is 404 without an active room, before any read", async () => {
    session = { organization: null };
    expect((await call(FILE)).status).toBe(404);
    expect(tables).toEqual([]);
  });
});
