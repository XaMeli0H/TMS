// readRateConfirmation: loads edit first, the room, the file checked by its bytes, then the read and the draft.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const order: string[] = [];
const reads: unknown[] = [];
let guardThrows = false;
let readAnswer: { ok: true; output: unknown } | { ok: false; code: string } = { ok: true, output: { load_number: "NW-1", broker_mc: "123456" } };

vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    order.push(`guard:${a.join(",")}`);
    if (guardThrows) throw new ActionError("forbidden");
    return { userId: "u1", organization: { id: ROOM }, member: { id: "m1" } };
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/documents/rate-con", () => ({
  RATE_CON_MAX_BYTES: 4 * 1024 * 1024,
  readRateCon: async (i: unknown) => {
    order.push("read");
    reads.push(i);
    return readAnswer;
  },
}));
vi.mock("@/lib/loads/rate-con-context", () => ({
  rateConContext: async (_db: unknown, org: string) => {
    order.push(`lists:${org}`);
    return { customers: [{ id: "C-1", name: "Northwind Freight", mc_number: "123456" }], places: [] };
  },
}));

const { readRateConfirmation } = await import("./rate-con");

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0, 0, 0, 0, 0, 0, 0, 0];

function form(file: File | null, room = ROOM): FormData {
  const f = new FormData();
  f.set("room_id", room);
  if (file) f.set("file", file);
  return f;
}
const pdf = (name = "rc.pdf", size = PDF.length) => new File([new Uint8Array(size).map((_, i) => PDF[i] ?? 0)], name, { type: "application/pdf" });

beforeEach(() => {
  order.length = 0;
  reads.length = 0;
  guardThrows = false;
  readAnswer = { ok: true, output: { load_number: "NW-1", broker_mc: "123456" } };
});

describe("readRateConfirmation", () => {
  it("throws before reading the form without loads edit", async () => {
    guardThrows = true;
    const f = form(pdf());
    const get = vi.spyOn(f, "get");
    await expect(readRateConfirmation(f)).rejects.toMatchObject({ code: "forbidden" });
    expect(order).toEqual(["guard:loads,edit"]);
    expect(get).not.toHaveBeenCalled();
  });

  it("refuses a form from another room", async () => {
    expect(await readRateConfirmation(form(pdf(), "22222222-2222-4222-8222-222222222222"))).toEqual({ error: "room_changed" });
    expect(order).toEqual(["guard:loads,edit"]);
  });

  it("returns the draft of a read document", async () => {
    const r = await readRateConfirmation(form(pdf()));
    expect(order).toEqual(["guard:loads,edit", "read", `lists:${ROOM}`]);
    expect(reads[0]).toMatchObject({ organizationId: ROOM, memberId: "m1", file: { type: "pdf" } });
    expect(r.draft?.customer).toEqual({ id: "C-1", name: "Northwind Freight" });
    expect(r.draft?.values.customer_ref).toBe("NW-1");
    expect(r.draft?.source).toEqual({ kind: "rate_con", fileName: "rc.pdf", problems: [] });
  });

  it("refuses a file over 4 MB without reading it", async () => {
    expect(await readRateConfirmation(form(pdf("big.pdf", 5 * 1024 * 1024)))).toEqual({ fieldErrors: { file: "rate_con_too_large" } });
    expect(order).toEqual(["guard:loads,edit"]);
  });

  it("refuses a file that is not a PDF, JPEG or PNG", async () => {
    const docx = new File([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])], "rc.docx");
    expect(await readRateConfirmation(form(docx))).toEqual({ fieldErrors: { file: "rate_con_type" } });
    const named = new File([new Uint8Array(PDF)], "rc.png");
    expect(await readRateConfirmation(form(named))).toEqual({ fieldErrors: { file: "rate_con_type" } });
    expect(await readRateConfirmation(form(null))).toEqual({ fieldErrors: { file: "rate_con_type" } });
    expect(order.filter((o) => o === "read")).toEqual([]);
  });

  it("passes the read's refusal on", async () => {
    readAnswer = { ok: false, code: "rate_con_limit" };
    expect(await readRateConfirmation(form(pdf()))).toEqual({ error: "rate_con_limit" });
  });
});
