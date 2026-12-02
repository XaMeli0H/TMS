// The accounting actions against a mocked Supabase client: the guard runs
// first and its refusal reaches the caller; the room is the session's (never a
// posted one); the form is checked before any call; the functions' codes land
// on their fields; every change is audited, and a failed audit says so; the
// settings are saved against the version the form saw.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const LOAD = "55555555-5555-4555-8555-555555555555";
const INVOICE = "66666666-6666-4666-8666-666666666666";
const SETTINGS = "77777777-7777-4777-8777-777777777777";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
const rpc = vi.fn();
const calls: [string, string, unknown[]][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "single", "order", "limit", "range", "insert", "update"]) {
    b[m] = (...a: unknown[]) => {
      calls.push([table, m, a]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
let assertError: Error | null = null;
const guard = vi.fn();
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (module: string, level: string) => {
    guard(module, level);
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["loads", "accounting"] }, member: { id: "m1" }, timezone: "America/Chicago" };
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
      return rpcResult;
    },
  }),
}));

import { ActionError } from "./action-error";
import { createInvoice, factorInvoice, markInvoicePaid, markInvoicesInQboFile, saveAccountingSettings, saveQboItemNames, unfactorInvoice, voidInvoice } from "./accounting";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
const head = { data: { id: INVOICE, load_id: LOAD, invoice_number: "INV-2611-00012", status: "issued", total_cents: 125_000 }, error: null };
/** The table was read or updated in the session's room (and never in another). */
const roomBound = (table: string) => {
  const rooms = calls.filter(([t, m, a]) => t === table && m === "eq" && a[0] === "organization_id").map(([, , a]) => a[1]);
  expect(rooms.length).toBeGreaterThan(0);
  expect(new Set(rooms)).toEqual(new Set([ROOM]));
};

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  auditError = null;
  calls.length = 0;
  for (const f of [rpc, audit, revalidatePath, guard]) f.mockReset();
});

describe("createInvoice", () => {
  it("asks for accounting edit first; the guard's refusal reaches the caller untouched", async () => {
    assertError = new ActionError("forbidden");
    await expect(createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED }))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("accounting", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a form of another room, or a malformed load or version, is refused before any call", async () => {
    expect(await createInvoice({}, form({ room_id: OTHER_ROOM, load_id: LOAD, updated_at: UPDATED }))).toEqual({ error: "room_changed" });
    expect(await createInvoice({}, form({ load_id: "x", updated_at: UPDATED }))).toMatchObject({ error: "invalid_input" });
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: "yesterday" }))).toMatchObject({ error: "invalid_input" });
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED, issued_on: "2026-02-30" }))).toMatchObject({ fieldErrors: { issued_on: "invalid_date" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("calls invoice_create in the session's room (today when no date) and audits the number, total and dates", async () => {
    rpcResult = { data: INVOICE, error: null };
    tableResults.invoice_list = [{ data: { invoice_number: "INV-2611-00012", total_cents: 125_000, issued_on: "2026-11-15", due_on: "2026-12-15" }, error: null }];
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED, organization_id: OTHER_ROOM }))).toEqual({ invoiceId: INVOICE });
    expect(rpc).toHaveBeenCalledWith("invoice_create", { p_org: ROOM, p_load_id: LOAD, p_expected_updated_at: UPDATED, p_issued_on: null });
    roomBound("invoice_list");
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "invoice",
      entityId: INVOICE,
      action: "create",
      payload: { load_id: LOAD, invoice_number: "INV-2611-00012", total_cents: 125_000, issued_on: "2026-11-15", due_on: "2026-12-15" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/accounting");
  });

  it("maps the function's codes: the date onto its field, the rest onto the form; an unknown error is save_failed", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "issue_date_invalid" } };
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED, issued_on: "2026-11-20" }))).toMatchObject({ fieldErrors: { issued_on: "issue_date_invalid" } });
    expect(rpc).toHaveBeenCalledWith("invoice_create", expect.objectContaining({ p_issued_on: "2026-11-20" }));
    for (const code of ["not_ready_to_bill", "no_charges", "stale_record", "not_found", "invoice_exists"]) {
      rpcResult = { data: null, error: { code: "P0001", message: code } };
      expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED }))).toMatchObject({ error: code });
    }
    rpcResult = { data: null, error: { code: "42501", message: "permission denied" } };
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED }))).toMatchObject({ error: "forbidden" });
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED }))).toMatchObject({ error: "save_failed" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("a failed audit leaves the invoice issued and says so", async () => {
    rpcResult = { data: INVOICE, error: null };
    auditError = new ActionError("audit_failed");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await createInvoice({}, form({ load_id: LOAD, updated_at: UPDATED }))).toMatchObject({ error: "audit_failed", invoiceId: INVOICE });
  });
});

describe("markInvoicePaid", () => {
  const pay = (over: Record<string, string> = {}) => form({ id: INVOICE, updated_at: UPDATED, paid_on: "2026-11-15", amount: "1,250.00", payment_method: "ach", payment_reference: " TRACE 0042 ", ...over });

  it("checks the form before any read or call", async () => {
    const r = await markInvoicePaid({}, pay({ paid_on: "", amount: "12.345", payment_method: "cash", payment_reference: "x".repeat(101) }));
    expect(r.fieldErrors).toEqual({ paid_on: "required", amount: "invalid_money", payment_method: "invalid_choice", payment_reference: "too_long" });
    expect(await markInvoicePaid({}, pay({ id: "nope" }))).toMatchObject({ error: "invalid_input" });
    expect(calls).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an invoice not in the session's room is not_found", async () => {
    tableResults.invoice_list = [{ data: null, error: null }];
    expect(await markInvoicePaid({}, pay())).toMatchObject({ error: "not_found" });
    roomBound("invoice_list");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("calls invoice_mark_paid with the amount in cents and audits the payment", async () => {
    tableResults.invoice_list = [head];
    expect(await markInvoicePaid({}, pay())).toEqual({});
    expect(rpc).toHaveBeenCalledWith("invoice_mark_paid", {
      p_org: ROOM, p_invoice_id: INVOICE, p_expected_updated_at: UPDATED, p_paid_on: "2026-11-15", p_amount_cents: 125_000, p_method: "ach", p_reference: "TRACE 0042",
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      entityType: "invoice", entityId: INVOICE, action: "mark_paid",
      payload: { load_id: LOAD, invoice_number: "INV-2611-00012", paid_on: "2026-11-15", amount_cents: 125_000, payment_method: "ach", payment_reference: "TRACE 0042" },
    }));
  });

  it("the function's refusals land on their fields", async () => {
    for (const [error, field] of [
      [{ code: "P0001", message: "paid_date_invalid" }, "paid_on"],
      [{ code: "P0001", message: "amount_mismatch" }, "amount"],
      [{ code: "P0001", message: "invalid_choice", details: "payment_method" }, "payment_method"],
      [{ code: "P0001", message: "invalid_input", details: "payment_reference" }, "payment_reference"],
    ] as const) {
      tableResults.invoice_list = [head];
      rpcResult = { data: null, error };
      expect(await markInvoicePaid({}, pay())).toMatchObject({ fieldErrors: { [field]: error.message } });
    }
    tableResults.invoice_list = [head];
    rpcResult = { data: null, error: { code: "P0001", message: "invoice_not_issued" } };
    expect(await markInvoicePaid({}, pay())).toMatchObject({ error: "invoice_not_issued" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("voidInvoice", () => {
  it("needs a reason of at most 500 characters before any call", async () => {
    expect(await voidInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: "  " }))).toMatchObject({ fieldErrors: { reason: "reason_required" } });
    expect(await voidInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: "x".repeat(501) }))).toMatchObject({ fieldErrors: { reason: "reason_too_long" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("voids in the session's room and audits the reason; a paid invoice is the form's error", async () => {
    tableResults.invoice_list = [head];
    expect(await voidInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: " Wrong rate " }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("invoice_void", { p_org: ROOM, p_invoice_id: INVOICE, p_expected_updated_at: UPDATED, p_reason: "Wrong rate" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "void", payload: { load_id: LOAD, invoice_number: "INV-2611-00012", reason: "Wrong rate" } }));
    tableResults.invoice_list = [head];
    rpcResult = { data: null, error: { code: "P0001", message: "invoice_not_issued" } };
    expect(await voidInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: "Again" }))).toMatchObject({ error: "invoice_not_issued" });
  });
});

describe("factorInvoice and unfactorInvoice", () => {
  const factor = (over: Record<string, string> = {}) => form({ id: INVOICE, updated_at: UPDATED, factored_on: "2026-11-15", factor_name: " Demo Factor ", fee: "75.02", advance: "2,425.48", ...over });

  it("asks for accounting edit first", async () => {
    assertError = new ActionError("forbidden");
    await expect(factorInvoice({}, factor())).rejects.toMatchObject({ code: "forbidden" });
    await expect(unfactorInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: "x" }))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("accounting", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("field errors before any call", async () => {
    expect(await factorInvoice({}, factor({ factored_on: "", factor_name: " ", fee: "abc", advance: "" }))).toMatchObject({
      fieldErrors: { factored_on: "required", factor_name: "required", fee: "invalid_money", advance: "invalid_money" },
    });
    expect(await unfactorInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: " " }))).toMatchObject({ fieldErrors: { reason: "reason_required" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("marks in the session's room in cents and audits it; amounts over the total land under the fee", async () => {
    tableResults.invoice_list = [head];
    expect(await factorInvoice({}, factor())).toEqual({});
    expect(rpc).toHaveBeenCalledWith("invoice_factor", { p_org: ROOM, p_invoice_id: INVOICE, p_expected_updated_at: UPDATED, p_on: "2026-11-15", p_name: "Demo Factor", p_fee_cents: 7_502, p_advance_cents: 242_548 });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "factor", payload: expect.objectContaining({ load_id: LOAD, factor_name: "Demo Factor", factor_fee_cents: 7_502 }) }));
    tableResults.invoice_list = [head];
    rpcResult = { data: null, error: { code: "P0001", message: "factor_amounts_invalid" } };
    expect(await factorInvoice({}, factor())).toMatchObject({ fieldErrors: { fee: "factor_amounts_invalid" } });
  });

  it("removes the mark and audits the reason", async () => {
    tableResults.invoice_list = [head];
    expect(await unfactorInvoice({}, form({ id: INVOICE, updated_at: UPDATED, reason: " Bought back " }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("invoice_unfactor", { p_org: ROOM, p_invoice_id: INVOICE, p_expected_updated_at: UPDATED, p_reason: "Bought back" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "unfactor", payload: expect.objectContaining({ reason: "Bought back" }) }));
  });
});

describe("saveAccountingSettings", () => {
  const settings = (over: Record<string, string> = {}) =>
    form({ carrier_details: "Demo Carrier LLC", remit_to: "PO Box 1", invoice_footer: "", default_payment_terms_days: "30", updated_at: "", ...over });
  const stored = { id: SETTINGS, updated_at: UPDATED, carrier_details: "Demo Carrier LLC", remit_to: null, invoice_footer: null, default_payment_terms_days: 30, factor_name: null, factor_fee_percent: null };

  it("asks for admin edit first", async () => {
    assertError = new ActionError("forbidden");
    await expect(saveAccountingSettings({}, settings())).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("admin", "edit");
  });

  it("the first save inserts the room's row and audits what it set", async () => {
    tableResults.accounting_settings = [{ data: null, error: null }, { data: { id: SETTINGS }, error: null }];
    expect(await saveAccountingSettings({}, settings())).toEqual({});
    expect(calls.find(([t, m]) => t === "accounting_settings" && m === "insert")?.[2][0]).toEqual({
      organization_id: ROOM, carrier_details: "Demo Carrier LLC", remit_to: "PO Box 1", invoice_footer: null, default_payment_terms_days: 30, factor_name: null, factor_fee_percent: null,
    });
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM, entityType: "accounting_settings", entityId: SETTINGS, action: "update",
      payload: { before: { carrier_details: null, remit_to: null, default_payment_terms_days: null }, after: { carrier_details: "Demo Carrier LLC", remit_to: "PO Box 1", default_payment_terms_days: 30 } },
    });
  });

  it("updates against the version the form saw; nothing updated is stale_record; an unchanged save audits nothing", async () => {
    tableResults.accounting_settings = [{ data: stored, error: null }, { data: [{ id: SETTINGS }], error: null }];
    expect(await saveAccountingSettings({}, settings({ updated_at: UPDATED }))).toEqual({});
    expect(calls.filter(([t, m, a]) => t === "accounting_settings" && m === "eq" && a[0] === "updated_at").map(([, , a]) => a[1])).toEqual([UPDATED]);
    roomBound("accounting_settings");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ payload: { before: { remit_to: null }, after: { remit_to: "PO Box 1" } } }));

    audit.mockReset();
    tableResults.accounting_settings = [{ data: stored, error: null }, { data: [], error: null }];
    expect(await saveAccountingSettings({}, settings({ updated_at: UPDATED }))).toMatchObject({ error: "stale_record" });
    expect(audit).not.toHaveBeenCalled();

    tableResults.accounting_settings = [{ data: { ...stored, remit_to: "PO Box 1" }, error: null }, { data: [{ id: SETTINGS }], error: null }];
    expect(await saveAccountingSettings({}, settings({ updated_at: UPDATED }))).toEqual({});
    expect(audit).not.toHaveBeenCalled();
  });

  it("a form opened before someone else's save, or before the row existed, is stale_record", async () => {
    tableResults.accounting_settings = [{ data: stored, error: null }];
    expect(await saveAccountingSettings({}, settings())).toMatchObject({ error: "stale_record" });
    tableResults.accounting_settings = [{ data: stored, error: null }];
    expect(await saveAccountingSettings({}, settings({ updated_at: "2026-11-16T15:00:00Z" }))).toMatchObject({ error: "stale_record" });
    tableResults.accounting_settings = [{ data: null, error: null }];
    expect(await saveAccountingSettings({}, settings({ updated_at: UPDATED }))).toMatchObject({ error: "stale_record" });
    tableResults.accounting_settings = [{ data: null, error: null }, { data: null, error: { code: "23505", message: "duplicate key" } }];
    expect(await saveAccountingSettings({}, settings())).toMatchObject({ error: "stale_record" });
  });

  it("field errors before any read", async () => {
    expect(await saveAccountingSettings({}, settings({ default_payment_terms_days: "200" }))).toMatchObject({ fieldErrors: { default_payment_terms_days: "terms_days_out_of_range" } });
    expect(calls).toEqual([]);
  });
});

describe("markInvoicesInQboFile", () => {
  const ids = (...list: string[]) => {
    const f = form({});
    for (const id of list) f.append("invoice_id", id);
    return f;
  };
  const SECOND = "88888888-8888-4888-8888-888888888888";

  it("asks for accounting edit first; a view-only download never reaches the function", async () => {
    assertError = new ActionError("forbidden");
    await expect(markInvoicesInQboFile({}, ids(INVOICE))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("accounting", "edit");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a form of another room, no ids, a bad id or more than 100 before any call", async () => {
    const other = ids(INVOICE);
    other.set("room_id", OTHER_ROOM);
    expect(await markInvoicesInQboFile({}, other)).toMatchObject({ error: "room_changed" });
    expect(await markInvoicesInQboFile({}, ids())).toMatchObject({ error: "invalid_input" });
    expect(await markInvoicesInQboFile({}, ids(INVOICE, "nope"))).toMatchObject({ error: "invalid_input" });
    const many = Array.from({ length: 101 }, (_, i) => `66666666-6666-4666-8666-${String(i).padStart(12, "0")}`);
    expect(await markInvoicesInQboFile({}, ids(...many))).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("marks in the session's room and audits each invoice marked", async () => {
    rpcResult = { data: [{ invoice_id: INVOICE, number: "INV-2611-00012", exported_at: UPDATED }], error: null };
    expect(await markInvoicesInQboFile({}, ids(INVOICE.toUpperCase(), INVOICE, SECOND))).toMatchObject({ marked: 1 });
    expect(rpc).toHaveBeenCalledWith("invoice_mark_qbo_exported", { p_org: ROOM, p_ids: [INVOICE, SECOND] });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "invoice", entityId: INVOICE, action: "qbo_exported", payload: { invoice_number: "INV-2611-00012", qbo_exported_at: UPDATED } });
    expect(revalidatePath).toHaveBeenCalledWith("/accounting");
  });

  it("the function's refusal is the answer; an unknown failure says the file was not marked; a failed audit says so", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await markInvoicesInQboFile({}, ids(INVOICE))).toMatchObject({ error: "forbidden" });
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await markInvoicesInQboFile({}, ids(INVOICE))).toMatchObject({ error: "qbo_mark_failed" });
    rpcResult = { data: [{ invoice_id: INVOICE, number: "INV-2611-00012", exported_at: UPDATED }], error: null };
    auditError = new Error("audit down");
    expect(await markInvoicesInQboFile({}, ids(INVOICE))).toMatchObject({ error: "audit_failed", marked: 1 });
  });
});

describe("saveQboItemNames", () => {
  const names = (fields: Record<string, string>) => form({ updated_at: UPDATED, ...fields });

  it("asks for admin edit first, like the other accounting settings", async () => {
    assertError = new ActionError("forbidden");
    await expect(saveQboItemNames({}, names({}))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("admin", "edit");
  });

  it("field errors before any read", async () => {
    expect(await saveQboItemNames({}, names({ qbo_item_linehaul: "x".repeat(101), qbo_item_lumper: "A\tB" }))).toMatchObject({
      fieldErrors: { qbo_item_linehaul: "qbo_item_name_too_long", qbo_item_lumper: "qbo_item_name_invalid" },
    });
    expect(calls).toEqual([]);
  });

  it("updates against the version the form saw and audits the names that changed", async () => {
    tableResults.accounting_settings = [
      { data: { id: SETTINGS, updated_at: UPDATED, qbo_item_names: { linehaul: "Freight" } }, error: null },
      { data: [{ id: SETTINGS }], error: null },
    ];
    expect(await saveQboItemNames({}, names({ qbo_item_linehaul: " Freight ", qbo_item_fuel_surcharge: "FSC", qbo_item_detention: "" }))).toEqual({});
    roomBound("accounting_settings");
    const update = calls.find(([t, m]) => t === "accounting_settings" && m === "update");
    expect(update?.[2][0]).toEqual({ qbo_item_names: { linehaul: "Freight", fuel_surcharge: "FSC" } });
    expect(calls.some(([t, m, a]) => t === "accounting_settings" && m === "eq" && a[0] === "updated_at" && a[1] === UPDATED)).toBe(true);
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "accounting_settings",
      entityId: SETTINGS,
      action: "update",
      payload: { before: { qbo_item_fuel_surcharge: null }, after: { qbo_item_fuel_surcharge: "FSC" } },
    });
  });

  it("the first save inserts the room's row; a form opened before someone else's save is stale_record", async () => {
    tableResults.accounting_settings = [{ data: null, error: null }, { data: { id: SETTINGS }, error: null }];
    expect(await saveQboItemNames({}, form({ updated_at: "", qbo_item_misc: "Accessorial" }))).toEqual({});
    const insert = calls.find(([t, m]) => t === "accounting_settings" && m === "insert");
    expect(insert?.[2][0]).toEqual({ organization_id: ROOM, qbo_item_names: { misc: "Accessorial" } });
    tableResults.accounting_settings = [{ data: { id: SETTINGS, updated_at: "2026-11-16T16:00:00.000001+00:00", qbo_item_names: {} }, error: null }];
    expect(await saveQboItemNames({}, names({}))).toMatchObject({ error: "stale_record" });
  });
});
