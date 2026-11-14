import type { BillingStatus, LoadStatus } from "@/types/database";
import { BILLING_TRANSITIONS, canChangeBilling } from "./billing";
import { BILLING_STATUSES, LOAD_STATUSES } from "./model";

describe("billing status (spec 5.6: changes only after delivered)", () => {
  it("transitions", () => {
    expect(BILLING_TRANSITIONS).toEqual({
      not_ready: ["missing_paperwork", "ready_to_bill"],
      missing_paperwork: ["ready_to_bill"],
      ready_to_bill: ["missing_paperwork", "billed"],
      billed: ["paid"],
      paid: [],
    });
  });

  it("contract values", () => {
    expect(canChangeBilling({ status: "at_receiver", billing_status: "not_ready" }, "ready_to_bill")).toEqual({ ok: false, code: "not_delivered" });
    expect(canChangeBilling({ status: "delivered", billing_status: "not_ready" }, "paid")).toEqual({ ok: false, code: "invalid_transition" });
    expect(canChangeBilling({ status: "delivered", billing_status: "billed" }, "paid")).toEqual({ ok: true });
  });

  it("every pair of billing statuses on a delivered load: allowed exactly when listed (same status is not a change)", () => {
    const allowed: string[] = [];
    for (const from of BILLING_STATUSES.map((s) => s.value)) {
      for (const to of BILLING_STATUSES.map((s) => s.value)) {
        const r = canChangeBilling({ status: "delivered", billing_status: from }, to);
        if (r.ok) allowed.push(`${from}>${to}`);
        else expect(r.code).toBe("invalid_transition");
      }
    }
    expect(allowed).toEqual([
      "not_ready>missing_paperwork",
      "not_ready>ready_to_bill",
      "missing_paperwork>ready_to_bill",
      "ready_to_bill>missing_paperwork",
      "ready_to_bill>billed",
      "billed>paid",
    ]);
  });

  it("every load status except delivered refuses with not_delivered, whatever the pair", () => {
    for (const status of LOAD_STATUSES.map((s) => s.value as LoadStatus)) {
      if (status === "delivered") continue;
      for (const to of BILLING_STATUSES.map((s) => s.value as BillingStatus)) {
        expect(canChangeBilling({ status, billing_status: "not_ready" }, to)).toEqual({ ok: false, code: "not_delivered" });
      }
    }
  });
});
