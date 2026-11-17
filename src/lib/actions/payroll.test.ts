// The payroll actions against a mocked Supabase client: the guard runs first
// and its refusal reaches the caller; the room is the session's (never a
// posted one); forms are checked before any write; the database's codes land
// on their fields; every change is audited with the settlement's number,
// driver and net only (never a line's amount), and a failed audit says so.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const DRIVER = "33333333-3333-4333-8333-333333333333";
const ST = "55555555-5555-4555-8555-555555555555";
const ITEM = "66666666-6666-4666-8666-666666666666";
const TERMS = "77777777-7777-4777-8777-777777777777";
const UPDATED = "2026-11-18T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
/** Answers of named functions (the escrow balance); every other call gets rpcResult. */
let rpcByName: Record<string, Result> = {};
const rpc = vi.fn();
const calls: [string, string, unknown[]][] = [];
const audit = vi.fn();
const redirect = vi.fn();

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "single", "insert", "update", "order", "limit"]) {
    b[m] = (...a: unknown[]) => {
      calls.push([table, m, a]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirect(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
let assertError: Error | null = null;
const guard = vi.fn();
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (module: string, level: string) => {
    guard(module, level);
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["payroll"] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
let auditError: Error | null = null;
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: async (e: unknown) => {
    audit(e);
    if (auditError) throw auditError;
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcByName[name] ?? rpcResult;
    },
  }),
}));

import { errorMessage } from "@/lib/errors/messages";
import { ActionError } from "./action-error";
import { addPayItem, addSettlementItem, approveSettlement, archivePayItem, buildSettlements, markSettlementPaid, savePayTerms, voidSettlement } from "./payroll";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
const head = (extra: Record<string, unknown> = {}) => ({
  data: { id: ST, settlement_number: "ST-2611-0004", driver_id: DRIVER, status: "draft", net_cents: 123_456, week_start: "2026-11-10", updated_at: UPDATED, ...extra },
  error: null,
});
const on = { id: ST, updated_at: UPDATED };
/** The table was read or updated in the session's room (and never in another). */
const roomBound = (table: string) => {
  const rooms = calls.filter(([t, m, a]) => t === table && m === "eq" && a[0] === "organization_id").map(([, , a]) => a[1]);
  expect(rooms.length).toBeGreaterThan(0);
  expect(new Set(rooms)).toEqual(new Set([ROOM]));
};

beforeEach(() => {
  // "Today" of the room is 2026-11-17 (a Tuesday) in every test: the amounts' date window depends on it.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T18:00:00Z"));
  tableResults = {};
  rpcByName = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  auditError = null;
  calls.length = 0;
  for (const f of [rpc, audit, guard, redirect]) f.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("guards", () => {
  it.each([
    ["savePayTerms", savePayTerms],
    ["addPayItem", addPayItem],
    ["archivePayItem", archivePayItem],
    ["buildSettlements", buildSettlements],
    ["approveSettlement", approveSettlement],
    ["markSettlementPaid", markSettlementPaid],
    ["voidSettlement", voidSettlement],
  ] as const)("%s asks for payroll edit first; a refusal reaches the caller untouched", async (_n, action) => {
    assertError = new ActionError("forbidden");
    await expect((action as (p: object, f: FormData) => Promise<unknown>)({}, form({}))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("payroll", "edit");
    expect(calls).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a form opened in another room before anything else", async () => {
    expect(await buildSettlements({}, form({ room_id: OTHER_ROOM, week: "2026-11-10" }))).toEqual({ error: "room_changed" });
    expect(await approveSettlement({}, form({ room_id: OTHER_ROOM, ...on }))).toEqual({ error: "room_changed" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("pay terms", () => {
  const perMile = { driver_id: DRIVER, pay_method: "per_mile", loaded_rate: "0.62", empty_rate: "", detention_share_pct: "50", escrow_weekly: "", escrow_target: "" };

  it("creates them in the session's room, audits and goes back to the driver's card", async () => {
    tableResults.driver_pay_terms = [{ data: { id: TERMS, driver_id: DRIVER, updated_at: UPDATED }, error: null }];
    await expect(savePayTerms({}, form({ ...perMile, organization_id: OTHER_ROOM, returnTo: `/drivers?id=${DRIVER}&pay=terms` }))).rejects.toThrow("NEXT_REDIRECT");
    const insert = calls.find(([t, m]) => t === "driver_pay_terms" && m === "insert")![2][0] as Record<string, unknown>;
    expect(insert).toMatchObject({ organization_id: ROOM, driver_id: DRIVER, pay_method: "per_mile", loaded_rate_mills: 620, empty_rate_mills: null, detention_share_pct: 50 });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "driver_pay_terms", entityId: TERMS, action: "create" }));
    expect(redirect).toHaveBeenCalledWith(`/drivers?id=${DRIVER}&pay=terms`);
  });

  it("never returns off the drivers' pages", async () => {
    tableResults.driver_pay_terms = [{ data: { id: TERMS, driver_id: DRIVER, updated_at: UPDATED }, error: null }];
    await expect(savePayTerms({}, form({ ...perMile, returnTo: "https://evil.example/" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(`/drivers?id=${DRIVER}`);
  });

  it("checks the form before writing", async () => {
    expect(await savePayTerms({}, form({ ...perMile, loaded_rate: "" }))).toMatchObject({ fieldErrors: { loaded_rate: "required" } });
    expect(calls).toEqual([]);
  });

  it("edits against the version the form saw and records only what changed", async () => {
    tableResults.driver_pay_terms = [
      { data: { id: TERMS, driver_id: DRIVER, updated_at: UPDATED, pay_method: "per_mile", loaded_rate_mills: 600, empty_rate_mills: null, pay_percent: null, percent_includes_fuel: false, detention_share_pct: 50, escrow_weekly_cents: 0, escrow_target_cents: null }, error: null },
      { data: [{ id: TERMS, updated_at: "2026-11-18T16:00:00Z" }], error: null },
    ];
    await expect(savePayTerms({}, form({ ...perMile, id: TERMS, updated_at: UPDATED }))).rejects.toThrow("NEXT_REDIRECT");
    roomBound("driver_pay_terms");
    expect(calls).toContainEqual(["driver_pay_terms", "eq", ["updated_at", UPDATED]]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "update", payload: { driver_id: DRIVER, before: { loaded_rate_mills: 600 }, after: { loaded_rate_mills: 620 } } }));
  });

  it("a stale version is refused", async () => {
    tableResults.driver_pay_terms = [{ data: { id: TERMS, driver_id: DRIVER, updated_at: "2026-01-01T00:00:00Z" }, error: null }];
    expect(await savePayTerms({}, form({ ...perMile, id: TERMS, updated_at: UPDATED }))).toMatchObject({ error: "stale_record" });
  });
});

describe("one-off amounts", () => {
  it("adds one waiting for the next settlement; the audit row names kind and day, not the amount", async () => {
    tableResults.driver_pay_items = [{ data: { id: ITEM }, error: null }];
    await expect(addPayItem({}, form({ driver_id: DRIVER, kind: "advance", item_on: "2026-11-12", amount: "200", note: "Fuel", load_id: "" }))).rejects.toThrow("NEXT_REDIRECT");
    const insert = calls.find(([t, m]) => t === "driver_pay_items" && m === "insert")![2][0] as Record<string, unknown>;
    expect(insert).toMatchObject({ organization_id: ROOM, driver_id: DRIVER, kind: "advance", amount_cents: 20_000 });
    const row = audit.mock.calls[0][0] as { payload: Record<string, unknown> };
    expect(row.payload).toEqual({ driver_id: DRIVER, kind: "advance", item_on: "2026-11-12" });
  });

  it("refuses an escrow refund above the balance less the refunds already waiting, with the balance in the sentence (QA MON-2)", async () => {
    rpcByName.driver_escrow_balance = { data: 12_000, error: null };
    tableResults.driver_pay_items = [{ data: [{ amount_cents: 7_000 }], error: null }];
    const r = await addPayItem({}, form({ driver_id: DRIVER, kind: "escrow_refund", item_on: "2026-11-12", amount: "50.01", note: "", load_id: "" }));
    expect(r).toMatchObject({ fieldErrors: { amount: "escrow_refund_over:5000" } });
    expect(errorMessage("escrow_refund_over:5000")).toBe("The escrow balance is $50.00. A refund can't be more than that.");
    expect(calls.some(([t, m]) => t === "driver_pay_items" && m === "insert")).toBe(false);
    expect(calls).toContainEqual(["driver_pay_items", "eq", ["kind", "escrow_refund"]]);
    roomBound("driver_pay_items");
  });

  it("a refund for a driver without escrow is refused; one within the balance is added", async () => {
    rpcByName.driver_escrow_balance = { data: 0, error: null };
    tableResults.driver_pay_items = [{ data: [], error: null }];
    expect(await addPayItem({}, form({ driver_id: DRIVER, kind: "escrow_refund", item_on: "2026-11-12", amount: "1", note: "", load_id: "" }))).toMatchObject({ fieldErrors: { amount: "escrow_refund_over:0" } });
    rpcByName.driver_escrow_balance = { data: 12_000, error: null };
    tableResults.driver_pay_items = [{ data: [], error: null }, { data: { id: ITEM }, error: null }];
    await expect(addPayItem({}, form({ driver_id: DRIVER, kind: "escrow_refund", item_on: "2026-11-12", amount: "120", note: "", load_id: "" }))).rejects.toThrow("NEXT_REDIRECT");
  });

  it("the database's refusals land on their fields (QA MON-2, MON-3)", async () => {
    tableResults.driver_pay_items = [{ data: null, error: { code: "P0001", message: "item_date_out_of_window" } }];
    expect(await addPayItem({}, form({ driver_id: DRIVER, kind: "bonus", item_on: "2026-11-12", amount: "5", note: "", load_id: "" }))).toMatchObject({ fieldErrors: { item_on: "item_date_out_of_window" } });
  });

  it("refuses a day outside the window: a year back to 31 days after the current week (QA MON-3)", async () => {
    for (const day of ["1900-01-01", "2025-11-16", "2027-01-19"]) {
      const r = await addPayItem({}, form({ driver_id: DRIVER, kind: "bonus", item_on: day, amount: "5", note: "", load_id: "" }));
      expect(r).toMatchObject({ fieldErrors: { item_on: "date_window:2025-11-17:2026-12-24" } });
    }
    expect(errorMessage("date_window:2025-11-17:2026-12-24")).toBe("Enter a date from Nov 17, 2025 to Dec 24, 2026.");
    expect(calls).toEqual([]);
  });

  it("archives a waiting one only; one on a settlement is changed there", async () => {
    tableResults.driver_pay_items = [{ data: { id: ITEM, driver_id: DRIVER, kind: "fine", item_on: "2026-11-12", settlement_id: ST, archived_at: null, updated_at: UPDATED }, error: null }];
    expect(await archivePayItem({}, form({ id: ITEM, updated_at: UPDATED }))).toEqual({ error: "item_in_settlement" });
    tableResults.driver_pay_items = [
      { data: { id: ITEM, driver_id: DRIVER, kind: "fine", item_on: "2026-11-12", settlement_id: null, archived_at: null, updated_at: UPDATED }, error: null },
      { data: [], error: null },
    ];
    expect(await archivePayItem({}, form({ id: ITEM, updated_at: UPDATED }))).toEqual({ error: "stale_record" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("settlements", () => {
  it("builds a week's drafts in the session's room and audits each with its number, driver and net", async () => {
    rpcResult = { data: [{ settlement_id: ST, driver_id: DRIVER }], error: null };
    tableResults.driver_settlement_list = [head()];
    expect(await buildSettlements({}, form({ week: "2026-11-10", organization_id: OTHER_ROOM }))).toEqual({ built: 1 });
    expect(rpc).toHaveBeenCalledWith("settlement_build", { p_org: ROOM, p_week_start: "2026-11-10" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "driver_settlement", entityId: ST, action: "create", payload: { settlement_number: "ST-2611-0004", driver_id: DRIVER, net_cents: 123_456 } });
  });

  it("refuses a week that is not a Tuesday before calling the database", async () => {
    expect(await buildSettlements({}, form({ week: "2026-11-11" }))).toMatchObject({ error: "week_invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("approves with the version the card holds; the database's code is the answer", async () => {
    tableResults.driver_settlement_list = [head()];
    rpcResult = { data: null, error: { code: "P0001", message: "week_not_ended" } };
    expect(await approveSettlement({}, form(on))).toMatchObject({ error: "week_not_ended" });
    expect(rpc).toHaveBeenCalledWith("settlement_approve", { p_org: ROOM, p_id: ST, p_expected_updated_at: UPDATED });
    expect(audit).not.toHaveBeenCalled();
  });

  it("an unknown database error is save_failed, never the raw message", async () => {
    tableResults.driver_settlement_list = [head()];
    rpcResult = { data: null, error: { code: "XX000", message: "internal detail" } };
    expect(await approveSettlement({}, form(on))).toMatchObject({ error: "save_failed" });
  });

  it("marks paid: form errors first; the database's day refusal lands on the field with the payroll sentence", async () => {
    expect(await markSettlementPaid({}, form({ ...on, paid_on: "", payment_method: "wire" }))).toMatchObject({ fieldErrors: { paid_on: "required", payment_method: "invalid_choice" } });
    expect(rpc).not.toHaveBeenCalled();
    tableResults.driver_settlement_list = [head({ status: "approved" })];
    rpcResult = { data: null, error: { code: "P0001", message: "paid_date_invalid" } };
    expect(await markSettlementPaid({}, form({ ...on, paid_on: "2026-11-16", payment_method: "ach" }))).toMatchObject({ fieldErrors: { paid_on: "settlement_paid_date_invalid" } });
  });

  it("adds a one-off line; the audit row keeps the net, not the line", async () => {
    tableResults.driver_settlement_list = [head(), head({ net_cents: 103_456 })];
    expect(await addSettlementItem({}, form({ ...on, kind: "advance", item_on: "2026-11-12", amount: "200", note: "", load_id: "" }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("settlement_add_item", expect.objectContaining({ p_org: ROOM, p_kind: "advance", p_amount_cents: 20_000, p_note: null, p_load_id: null }));
    const row = audit.mock.calls[0][0] as { action: string; payload: Record<string, unknown> };
    expect(row.action).toBe("add_item");
    expect(row.payload).toEqual({ settlement_number: "ST-2611-0004", driver_id: DRIVER, net_cents: 103_456 });
  });

  it("a line on a draft is dated within its own week's window, and a refund within the balance (QA MON-2, MON-3)", async () => {
    tableResults.driver_settlement_list = [head()];
    expect(await addSettlementItem({}, form({ ...on, kind: "bonus", item_on: "2031-01-01", amount: "5", note: "", load_id: "" }))).toMatchObject({ fieldErrors: { item_on: "date_window:2025-11-16:2026-12-17" } });
    tableResults.driver_settlement_list = [head()];
    rpcByName.driver_escrow_balance = { data: 3_000, error: null };
    tableResults.driver_pay_items = [{ data: [], error: null }];
    expect(await addSettlementItem({}, form({ ...on, kind: "escrow_refund", item_on: "2026-11-12", amount: "30.01", note: "", load_id: "" }))).toMatchObject({ fieldErrors: { amount: "escrow_refund_over:3000" } });
    expect(rpc).not.toHaveBeenCalledWith("settlement_add_item", expect.anything());
    tableResults.driver_settlement_list = [head()];
    rpcResult = { data: null, error: { code: "P0001", message: "escrow_refund_over_balance" } };
    rpcByName.driver_escrow_balance = { data: 3_000, error: null };
    tableResults.driver_pay_items = [{ data: [], error: null }];
    expect(await addSettlementItem({}, form({ ...on, kind: "escrow_refund", item_on: "2026-11-12", amount: "30", note: "", load_id: "" }))).toMatchObject({ fieldErrors: { amount: "escrow_refund_over_balance" } });
  });

  it("voids with a note; a failed audit says the change stands but is not recorded", async () => {
    tableResults.driver_settlement_list = [head({ status: "paid" }), head({ status: "void" })];
    auditError = new Error("down");
    expect(await voidSettlement({}, form({ ...on, note: "Wrong driver" }))).toMatchObject({ error: "audit_failed" });
    expect(rpc).toHaveBeenCalledWith("settlement_void", { p_org: ROOM, p_id: ST, p_expected_updated_at: UPDATED, p_note: "Wrong driver" });
  });

  it("a settlement of another room is not found before any call", async () => {
    tableResults.driver_settlement_list = [{ data: null, error: null }];
    expect(await voidSettlement({}, form({ ...on, note: "x" }))).toMatchObject({ error: "not_found" });
    roomBound("driver_settlement_list");
    expect(rpc).not.toHaveBeenCalled();
  });
});
