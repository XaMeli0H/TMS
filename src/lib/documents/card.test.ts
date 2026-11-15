import { documentOffers, podLine } from "./card";
import type { BillingStatus, LoadDocumentReviewStatus } from "@/types/database";

const all = { edit: true, review: true };
const open = { billing_status: "not_ready" as BillingStatus };

describe("documentOffers", () => {
  it("offers Accept and Reject to a reviewer on a pending document, Remove to an editor", () => {
    expect(documentOffers({ review_status: "pending" }, open, all)).toEqual({ accept: true, reject: true, remove: true });
    expect(documentOffers({ review_status: "pending" }, open, { edit: true, review: false })).toEqual({ accept: false, reject: false, remove: true });
    expect(documentOffers({ review_status: "pending" }, open, { edit: false, review: true })).toEqual({ accept: true, reject: true, remove: false });
    expect(documentOffers({ review_status: "pending" }, open, { edit: false, review: false })).toEqual({ accept: false, reject: false, remove: false });
  });

  it("lets a decision be corrected: an accepted one can be rejected, a rejected one accepted", () => {
    expect(documentOffers({ review_status: "accepted" }, open, all)).toEqual({ accept: false, reject: true, remove: true });
    expect(documentOffers({ review_status: "rejected" }, open, all)).toEqual({ accept: true, reject: false, remove: true });
  });

  it.each(["ready_to_bill", "missing_paperwork"] as BillingStatus[])("before billing (%s) everything stays open", (b) => {
    expect(documentOffers({ review_status: "accepted" }, { billing_status: b }, all)).toEqual({ accept: false, reject: true, remove: true });
  });

  it.each(["billed", "paid"] as BillingStatus[])("once %s: no review changes; an accepted document stays, others may go", (b) => {
    for (const r of ["pending", "accepted", "rejected"] as LoadDocumentReviewStatus[]) {
      expect(documentOffers({ review_status: r }, { billing_status: b }, all)).toEqual({ accept: false, reject: false, remove: r !== "accepted" });
    }
  });
});

describe("podLine", () => {
  const pod = (review_status: LoadDocumentReviewStatus, archived_at: string | null = null) => ({ kind: "pod" as const, review_status, archived_at });

  it("speaks on a delivered load without an accepted POD", () => {
    expect(podLine({ status: "delivered" }, [])).toBe("No accepted POD yet");
    expect(podLine({ status: "delivered" }, [pod("pending"), pod("rejected")])).toBe("No accepted POD yet");
    expect(podLine({ status: "delivered" }, [pod("accepted", "2026-11-15T00:00:00Z")])).toBe("No accepted POD yet");
    expect(podLine({ status: "delivered" }, [{ kind: "bol", review_status: "accepted", archived_at: null }])).toBe("No accepted POD yet");
  });

  it("is silent once a POD is accepted, and on a load not delivered", () => {
    expect(podLine({ status: "delivered" }, [pod("rejected"), pod("accepted")])).toBeNull();
    expect(podLine({ status: "assigned" }, [])).toBeNull();
    expect(podLine({ status: "cancelled" }, [])).toBeNull();
  });
});
