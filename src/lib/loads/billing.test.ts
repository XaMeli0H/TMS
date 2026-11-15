import type { BillingStatus, LoadStatus, PodState } from "@/types/database";
import { BILLING_TRANSITIONS, billingNoteRequired, billingResettable, canChangeBilling } from "./billing";
import { BILLING_STATUSES, LOAD_STATUSES } from "./model";

const done = (billing_status: BillingStatus, pod_state: PodState = "accepted") => ({ status: "delivered" as const, billing_status, pod_state });

describe("billing status (spec 5.6: changes only after delivered; Phase 5: billed and paid only through an invoice)", () => {
  it("transitions by hand", () => {
    expect(BILLING_TRANSITIONS).toEqual({
      not_ready: ["missing_paperwork", "ready_to_bill"],
      missing_paperwork: ["ready_to_bill", "not_ready"],
      ready_to_bill: ["missing_paperwork", "not_ready"],
      billed: [],
      paid: [],
    });
  });

  it("contract values", () => {
    expect(canChangeBilling({ status: "at_receiver", billing_status: "not_ready", pod_state: "accepted" }, "ready_to_bill")).toEqual({ ok: false, code: "not_delivered" });
    expect(canChangeBilling(done("not_ready"), "paid")).toEqual({ ok: false, code: "invoice_required" });
    expect(canChangeBilling(done("ready_to_bill"), "billed")).toEqual({ ok: false, code: "invoice_required" });
    expect(canChangeBilling(done("billed"), "paid")).toEqual({ ok: false, code: "invoice_required" });
    expect(canChangeBilling(done("billed"), "ready_to_bill", "Wrong rate")).toEqual({ ok: false, code: "invoice_required" });
    expect(canChangeBilling(done("not_ready"), "ready_to_bill")).toEqual({ ok: true });
    expect(canChangeBilling(done("not_ready"), "written_off")).toEqual({ ok: false, code: "invalid_transition" });
  });

  it("every pair of billing statuses on a delivered load with an accepted POD: allowed exactly when listed; billed and paid only by invoice", () => {
    const allowed: string[] = [];
    for (const from of BILLING_STATUSES.map((s) => s.value)) {
      for (const to of BILLING_STATUSES.map((s) => s.value)) {
        const r = canChangeBilling(done(from), to, "Corrected");
        if (r.ok) allowed.push(`${from}>${to}`);
        else expect(r.code).toBe(["billed", "paid"].includes(from) || ["billed", "paid"].includes(to) ? "invoice_required" : "invalid_transition");
      }
    }
    expect(allowed).toEqual([
      "not_ready>missing_paperwork",
      "not_ready>ready_to_bill",
      "missing_paperwork>not_ready",
      "missing_paperwork>ready_to_bill",
      "ready_to_bill>not_ready",
      "ready_to_bill>missing_paperwork",
    ]);
  });

  it("every load status except delivered refuses with not_delivered, whatever the pair", () => {
    for (const status of LOAD_STATUSES.map((s) => s.value as LoadStatus)) {
      if (status === "delivered") continue;
      for (const to of BILLING_STATUSES.map((s) => s.value as BillingStatus)) {
        expect(canChangeBilling({ status, billing_status: "not_ready", pod_state: "none" }, to)).toEqual({ ok: false, code: "not_delivered" });
      }
    }
  });

  it("billing that started can be undone while billed (void), never once paid", () => {
    expect(billingResettable("billed")).toBe(true);
    expect(billingResettable("ready_to_bill")).toBe(true);
    expect(billingResettable("paid")).toBe(false);
  });
});

describe("the POD requirement (Phase 5, item 1)", () => {
  it("ready_to_bill needs an accepted POD; a pending or no POD is pod_required", () => {
    for (const pod of ["none", "pending"] as const) {
      for (const from of ["not_ready", "missing_paperwork"] as const) {
        expect(canChangeBilling(done(from, pod), "ready_to_bill", "Has a note")).toEqual({ ok: false, code: "pod_required" });
      }
    }
    expect(canChangeBilling(done("missing_paperwork", "accepted"), "ready_to_bill")).toEqual({ ok: true });
  });
  it("the override needs a note; with one it passes; with an accepted POD it changes nothing", () => {
    expect(canChangeBilling(done("not_ready", "none"), "ready_to_bill", null, true)).toEqual({ ok: false, code: "note_required" });
    expect(canChangeBilling(done("not_ready", "pending"), "ready_to_bill", "  ", true)).toEqual({ ok: false, code: "note_required" });
    expect(canChangeBilling(done("not_ready", "none"), "ready_to_bill", "Receiver emailed the POD", true)).toEqual({ ok: true });
    expect(canChangeBilling(done("not_ready", "accepted"), "ready_to_bill", null, true)).toEqual({ ok: true });
  });
  it("the POD is not asked for other moves", () => {
    expect(canChangeBilling(done("not_ready", "none"), "missing_paperwork")).toEqual({ ok: true });
    expect(canChangeBilling(done("ready_to_bill", "none"), "missing_paperwork")).toEqual({ ok: true });
  });
});

describe("billing corrections backwards (review P4, owner-level ruling)", () => {
  it("each way back needs a non-blank note; forward moves do not", () => {
    for (const [from, to] of [["missing_paperwork", "not_ready"], ["ready_to_bill", "not_ready"]] as const) {
      expect(billingNoteRequired(from, to)).toBe(true);
      expect(canChangeBilling(done(from), to)).toEqual({ ok: false, code: "note_required" });
      expect(canChangeBilling(done(from), to, "  ")).toEqual({ ok: false, code: "note_required" });
      expect(canChangeBilling(done(from), to, "Invoice voided")).toEqual({ ok: true });
    }
    expect(billingNoteRequired("ready_to_bill", "missing_paperwork")).toBe(false);
    expect(billingNoteRequired("billed", "ready_to_bill")).toBe(false);
  });
  it("not_delivered, invoice_required and invalid_transition come before pod_required and note_required", () => {
    for (const to of ["not_ready", "missing_paperwork", "ready_to_bill", "billed"] as const) {
      expect(canChangeBilling(done("paid", "none"), to)).toEqual({ ok: false, code: "invoice_required" });
    }
    expect(canChangeBilling({ status: "at_receiver", billing_status: "not_ready", pod_state: "none" }, "ready_to_bill")).toEqual({ ok: false, code: "not_delivered" });
    expect(canChangeBilling(done("not_ready", "none"), "not_ready")).toEqual({ ok: false, code: "invalid_transition" });
  });
});
