import { describe, expect, it } from "vitest";
import type { BillingStatus, InvoiceStatus, LoadStatus } from "@/types/database";
import { loadBilling } from "./load-billing";

const inv = (sequence: number, status: InvoiceStatus, due_on = "2026-12-01") => ({
  id: `i${sequence}`,
  sequence,
  invoice_number: `INV-2611-00012${sequence > 1 ? `-${sequence}` : ""}`,
  status,
  issued_on: "2026-11-01",
  due_on,
  paid_on: status === "paid" ? "2026-11-10" : null,
});
const load = (status: LoadStatus, billing_status: BillingStatus) => ({ status, billing_status });
const TODAY = "2026-11-15";
const BILL = { bill: true };
const VIEW = { bill: false };

describe("loadBilling: the card's Billing section", () => {
  it("is not shown before delivery and without invoices", () => {
    expect(loadBilling(load("at_receiver", "not_ready"), [], BILL, TODAY)).toBeNull();
    expect(loadBilling(load("cancelled", "not_ready"), [], BILL, TODAY)).toBeNull();
  });

  it("a delivered load not ready yet: an accounting editor is told to move it to Ready to bill", () => {
    for (const b of ["not_ready", "missing_paperwork"] as const) {
      const v = loadBilling(load("delivered", b), [], BILL, TODAY)!;
      expect(v.live).toBeNull();
      expect(v.offers).toEqual({ create: false, markPaid: false, void: false, moveToReady: true });
      expect(v.hint).toBe("Move this load to Ready to bill to create its invoice.");
      // Someone who cannot bill: accounting's job, no control.
      const w = loadBilling(load("delivered", b), [], VIEW, TODAY)!;
      expect(w.offers.moveToReady).toBe(false);
      expect(w.hint).toBe("No invoice yet.");
    }
  });

  it("ready to bill: Create invoice for an editor only", () => {
    const v = loadBilling(load("delivered", "ready_to_bill"), [], BILL, TODAY)!;
    expect(v.offers).toEqual({ create: true, markPaid: false, void: false, moveToReady: false });
    expect(v.hint).toBeNull();
    expect(loadBilling(load("delivered", "ready_to_bill"), [], VIEW, TODAY)!.hint).toBe("Ready to bill. Accounting creates the invoice.");
  });

  it("billed: the live invoice with Mark paid and Void; the voided ones listed apart", () => {
    const v = loadBilling(load("delivered", "billed"), [inv(2, "issued"), inv(1, "void")], BILL, TODAY)!;
    expect(v.live?.invoice_number).toBe("INV-2611-00012-2");
    expect(v.voided.map((i) => i.invoice_number)).toEqual(["INV-2611-00012"]);
    expect(v.offers).toEqual({ create: false, markPaid: true, void: true, moveToReady: false });
    expect(v.overdue).toBe(false);
    expect(loadBilling(load("delivered", "billed"), [inv(1, "issued")], VIEW, TODAY)!.offers).toEqual({ create: false, markPaid: false, void: false, moveToReady: false });
  });

  it("an issued invoice past its due date is overdue", () => {
    expect(loadBilling(load("delivered", "billed"), [inv(1, "issued", "2026-11-14")], VIEW, TODAY)!.overdue).toBe(true);
    expect(loadBilling(load("delivered", "billed"), [inv(1, "issued", "2026-11-15")], VIEW, TODAY)!.overdue).toBe(false);
  });

  it("paid: nothing to do", () => {
    const v = loadBilling(load("delivered", "paid"), [inv(1, "paid", "2026-11-01")], BILL, TODAY)!;
    expect(v.live?.status).toBe("paid");
    expect(v.overdue).toBe(false);
    expect(v.offers).toEqual({ create: false, markPaid: false, void: false, moveToReady: false });
  });

  it("after a void the load is ready to bill again: Create invoice, the void listed", () => {
    const v = loadBilling(load("delivered", "ready_to_bill"), [inv(1, "void")], BILL, TODAY)!;
    expect(v.live).toBeNull();
    expect(v.voided).toHaveLength(1);
    expect(v.offers.create).toBe(true);
  });

  it("with the room's Accounting off nobody acts here", () => {
    const v = loadBilling(load("delivered", "billed"), [inv(1, "issued")], { bill: true, accountingOff: true }, TODAY)!;
    expect(v.offers).toEqual({ create: false, markPaid: false, void: false, moveToReady: false });
    expect(loadBilling(load("delivered", "not_ready"), [], { bill: true, accountingOff: true }, TODAY)!.hint).toBe("No invoice yet.");
  });
});

describe("a cancelled load with TONU", () => {
  const can = { bill: true };
  it("offers Create invoice; without TONU there is no section", () => {
    const l = { status: "cancelled" as const, billing_status: "not_ready" as const };
    expect(loadBilling(l, [], can, "2026-12-02")).toBeNull();
    expect(loadBilling({ ...l, tonu_cents: 0 }, [], can, "2026-12-02")).toBeNull();
    expect(loadBilling({ ...l, tonu_cents: 15_000 }, [], can, "2026-12-02")?.offers).toMatchObject({ create: true, moveToReady: false });
    expect(loadBilling({ ...l, tonu_cents: 15_000 }, [], { bill: false }, "2026-12-02")?.offers.create).toBe(false);
    expect(loadBilling({ ...l, tonu_cents: 15_000, imported: true }, [], can, "2026-12-02")).toBeNull();
  });
});
