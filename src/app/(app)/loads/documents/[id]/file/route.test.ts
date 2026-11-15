// The view route: loads view, the active room's live document only, then a redirect to a 60-second signed address.
const ROOM = "11111111-1111-4111-8111-111111111111";
const DOC = "66666666-6666-4666-8666-666666666666";
const PATH = `${ROOM}/55555555-5555-4555-8555-555555555555/77777777-7777-4777-8777-777777777777.pdf`;

const guard = vi.fn();
vi.mock("@/lib/auth/guards", () => ({ requireModule: async (...a: unknown[]) => (guard(...a), { organization: { id: ROOM } }) }));
let row: { data: unknown; error: unknown } = { data: null, error: null };
const eqCalls: [string, unknown][] = [];
const isCalls: [string, unknown][] = [];
const signCalls: [string, number][] = [];
let signResult: { data: unknown; error: unknown } = { data: { signedUrl: "http://storage.test/object/sign/x?token=t" }, error: null };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (k: string, v: unknown) => (eqCalls.push([k, v]), b);
    b.is = (k: string, v: unknown) => (isCalls.push([k, v]), b);
    b.maybeSingle = async () => row;
    return {
      from: () => b,
      storage: { from: () => ({ createSignedUrl: async (p: string, s: number) => (signCalls.push([p, s]), signResult) }) },
    };
  },
}));

import { GET } from "./route";

const call = (id: string) => GET(new Request(`http://localhost/loads/documents/${id}/file`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  guard.mockClear();
  eqCalls.length = 0;
  isCalls.length = 0;
  signCalls.length = 0;
  row = { data: { file_path: PATH }, error: null };
  signResult = { data: { signedUrl: "http://storage.test/object/sign/x?token=t" }, error: null };
});

describe("GET /loads/documents/[id]/file", () => {
  it("guards with loads view, reads the active room's live document and redirects to a 60-second address", async () => {
    const res = await call(DOC);
    expect(guard).toHaveBeenCalledWith("loads", "view");
    expect(eqCalls).toEqual([["organization_id", ROOM], ["id", DOC]]);
    expect(isCalls).toEqual([["archived_at", null]]);
    expect(signCalls).toEqual([[PATH, 60]]);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://storage.test/object/sign/x?token=t");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 404 for a malformed id, a document not in the room (or removed), and a failed signature", async () => {
    expect((await call("nope")).status).toBe(404);
    row = { data: null, error: null };
    expect((await call(DOC)).status).toBe(404);
    row = { data: { file_path: PATH }, error: null };
    signResult = { data: null, error: { message: "Object not found" } };
    expect((await call(DOC)).status).toBe(404);
  });
});
