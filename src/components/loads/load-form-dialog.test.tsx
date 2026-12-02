import { isValidElement, type ReactElement } from "react";
import type { OrgSessionContext } from "@/lib/auth/session";
import { detail, fixtureOptions, loadRow } from "@/lib/loads/form-model.fixtures";
import type { LoadDetail } from "@/lib/loads/types";
import { DialogNotice } from "./dialog-notice";
import { LoadForm, type LoadFormProps } from "./load-form";
import { isLoadEditable, LoadFormDialog } from "./load-form-dialog";

const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const calls: { fn: string; org: string; arg?: unknown }[] = [];
let stored: LoadDetail | null = null;
let rights: { edit: boolean } = { edit: true };
let stock = { customers: true, places: true };
const stockOrgs: string[] = [];

vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, m: string, level: string) => m === "loads" && (level === "view" || rights.edit) }));
vi.mock("@/lib/loads/queries", () => ({
  getLoadDetail: async (org: string, id: string) => {
    calls.push({ fn: "detail", org, arg: id });
    return id === LOAD ? stored : null;
  },
  getLoadFormOptions: async (org: string, exclude: string | null) => {
    calls.push({ fn: "options", org, arg: exclude });
    return fixtureOptions();
  },
  getPlacesById: async (org: string, ids: string[]) => {
    calls.push({ fn: "places", org, arg: ids });
    return [];
  },
  getPickerStock: async (org: string) => {
    stockOrgs.push(org);
    return stock;
  },
}));
vi.mock("./load-form", () => ({ LoadForm: () => null }));

function session(memberId: string | null): OrgSessionContext {
  return { organization: { id: ROOM }, member: memberId ? { id: memberId } : null, timezone: "America/Chicago" } as unknown as OrgSessionContext;
}

/** The notice LoadFormDialog shows instead of the form (OPS-8), or null. */
async function notice(sp: Record<string, string>) {
  const el = await LoadFormDialog({ session: session("M-1"), searchParams: sp, returnTo: "/loads", closeHref: "/loads?tab=all" });
  if (!isValidElement(el) || (el as ReactElement).type !== DialogNotice) return null;
  return (el as ReactElement<{ title: string; text: string; closeHref: string }>).props;
}

async function dialog(sp: Record<string, string>, s = session("M-1")) {
  const el = await LoadFormDialog({ session: s, searchParams: sp, returnTo: "/loads?edit=x", closeHref: "/loads" });
  if (el === null) return null;
  expect(isValidElement(el) && (el as ReactElement).type === LoadForm).toBe(true);
  return (el as ReactElement<LoadFormProps>).props;
}

beforeEach(() => {
  calls.length = 0;
  stored = { ...detail, load: loadRow({ id: LOAD }) };
  rights = { edit: true };
  stock = { customers: true, places: true };
  stockOrgs.length = 0;
});

describe("LoadFormDialog", () => {
  it("new=1: the room's options, the member as dispatcher", async () => {
    const p = await dialog({ new: "1" });
    expect(p).toMatchObject({ detail: null, places: [], defaultDispatcherId: "M-1", closeHref: "/loads", returnTo: "/loads?edit=x" });
    expect(calls).toEqual([{ fn: "options", org: ROOM, arg: null }]);
  });

  it("new=1&copy=<id>: a new load filled from the room's load; an unknown or malformed id opens it empty with a note", async () => {
    const p = await dialog({ new: "1", copy: LOAD });
    expect(p).toMatchObject({ detail: null, note: `Copy of ${stored?.load.load_number}. Set the dates and crew` });
    expect(p?.draft?.source).toEqual({ kind: "copy", loadNumber: stored?.load.load_number });
    expect(calls).toContainEqual({ fn: "detail", org: ROOM, arg: LOAD });
    for (const copy of ["66666666-6666-4666-8666-666666666666", "nope"]) {
      const q = await dialog({ new: "1", copy });
      expect(q).toMatchObject({ detail: null, draft: undefined, note: "Load to copy not found" });
    }
    expect((await dialog({ edit: LOAD, copy: LOAD }))?.note).toBeUndefined(); // copy belongs to new=1 only
  });

  it("no dispatcher default for someone who is not an active member of the room", async () => {
    expect((await dialog({ new: "1" }, session(null)))?.defaultDispatcherId).toBeNull();
    expect((await dialog({ new: "1" }, session("M-OTHER")))?.defaultDispatcherId).toBeNull();
  });

  it("edit: the load and its places, read in the session's room", async () => {
    const p = await dialog({ edit: LOAD });
    expect(p?.detail?.load.id).toBe(LOAD);
    expect(p?.detail?.events).toEqual([]);
    expect(calls).toContainEqual({ fn: "places", org: ROOM, arg: ["GRV", "PDX"] });
    expect(calls).toContainEqual({ fn: "options", org: ROOM, arg: LOAD }); // the truck's last drop leaves out this load
    expect(calls.every((c) => c.org === ROOM)).toBe(true);
  });

  it("renders nothing, reading nothing, without loads edit or without a parameter", async () => {
    rights = { edit: false };
    expect(await dialog({ new: "1" })).toBeNull();
    expect(await dialog({ edit: LOAD })).toBeNull();
    rights = { edit: true };
    expect(await dialog({})).toBeNull();
    expect(await dialog({ new: "0" })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a malformed or unknown id gets the not-found notice of ?id= (one sentence for both); a cancelled, billed or paid load says why (OPS-8)", async () => {
    const notFound = { title: "Load not found", text: "This load was not found. It may have been removed, or it belongs to another company.", closeHref: "/loads?tab=all" };
    expect(await notice({ edit: "nope" })).toEqual(notFound);
    expect(await notice({ edit: "66666666-6666-4666-8666-666666666666" })).toEqual(notFound);
    stored = { ...detail, load: loadRow({ id: LOAD, status: "cancelled" }) };
    expect((await notice({ edit: LOAD }))?.text).toBe("This load is cancelled. It can no longer be edited.");
    for (const o of [{ billing_status: "billed" }, { billing_status: "paid" }] as const) {
      stored = { ...detail, load: loadRow({ id: LOAD, ...o }) };
      expect((await notice({ edit: LOAD }))?.text).toBe("This load is billed. It can't be edited until its billing status is reset.");
    }
    stored = { ...detail, load: loadRow({ id: LOAD, status: "delivered", billing_status: "ready_to_bill" }) };
    expect(await dialog({ edit: LOAD })).not.toBeNull();
  });

  it("new wins over edit: ?new=1&edit=<id> opens the create dialog without reading the load", async () => {
    expect((await dialog({ new: "1", edit: LOAD }))?.detail).toBeNull();
    expect(calls.some((c) => c.fn === "detail")).toBe(false);
  });

  it("an empty edit parameter is absent: ?new=1&edit= opens the create dialog", async () => {
    expect((await dialog({ new: "1", edit: "" }))?.detail).toBeNull();
    expect(await dialog({ edit: "" })).toBeNull();
  });

  it("isLoadEditable", () => {
    expect(isLoadEditable({ status: "delivered", billing_status: "missing_paperwork" })).toBe(true);
    expect(isLoadEditable({ status: "booked", billing_status: "paid" })).toBe(false);
  });
});

// ── Fix wave W2, item 4 ──
describe("LoadFormDialog in an empty room", () => {
  it("tells the customer and place pickers the room has none (read in the session's room); no link without the right", async () => {
    stock = { customers: false, places: false };
    const p = await dialog({ new: "1" });
    expect(stockOrgs).toEqual([ROOM]);
    // This test's rights give loads edit only: the sentences come without links.
    expect(p?.empties).toEqual({ customer: { text: "No customers yet." }, place: { text: "No places yet." }, driver: { text: "No drivers yet." }, truck: { text: "No trucks yet." }, trailer: { text: "No trailers yet." } });
  });

  it("a room with customers and places keeps the pickers as they were", async () => {
    const p = await dialog({ new: "1" });
    expect(p?.empties?.customer).toBeUndefined();
    expect(p?.empties?.place).toBeUndefined();
  });
});
