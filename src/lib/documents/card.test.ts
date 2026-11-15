import { documentOffers, driverLinkOffers, driverLinkState, filesCount, podLine } from "./card";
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

describe("driverLinkState and driverLinkOffers", () => {
  const now = new Date("2026-11-20T12:00:00Z");
  const open = { status: "assigned", billing_status: "not_ready", archived_at: null } as const;
  const link = (over: Partial<{ expires_at: string; revoked_at: string | null; archived_at: string | null; uploads_count: number }> = {}) => ({
    expires_at: "2026-11-28T12:00:00Z",
    revoked_at: null,
    archived_at: null,
    uploads_count: 3,
    ...over,
  });

  it("no link, or a revoked one, is none", () => {
    expect(driverLinkState(null, open, now)).toEqual({ state: "none" });
    expect(driverLinkState(link({ revoked_at: "2026-11-19T00:00:00Z" }), open, now)).toEqual({ state: "none" });
  });

  it("active until it expires, with its file count", () => {
    expect(driverLinkState(link(), open, now)).toEqual({ state: "active", expiresAt: "2026-11-28T12:00:00Z", files: 3 });
  });

  it("says why a link no longer takes files", () => {
    expect(driverLinkState(link({ expires_at: "2026-11-20T11:59:59Z" }), open, now)).toMatchObject({ state: "inactive", reason: "expired" });
    expect(driverLinkState(link({ uploads_count: 30 }), open, now)).toMatchObject({ state: "inactive", reason: "full", files: 30 });
    expect(driverLinkState(link(), { ...open, status: "cancelled" }, now)).toMatchObject({ state: "inactive", reason: "load_closed" });
    expect(driverLinkState(link(), { ...open, billing_status: "billed" }, now)).toMatchObject({ state: "inactive", reason: "load_closed" });
  });

  it("offers a new link while the load takes uploads, Revoke while a link stands, nothing without loads edit", () => {
    const active = driverLinkState(link(), open, now);
    expect(driverLinkOffers(active, open, true)).toEqual({ issue: true, revoke: true });
    expect(driverLinkOffers({ state: "none" }, open, true)).toEqual({ issue: true, revoke: false });
    expect(driverLinkOffers(active, { ...open, status: "cancelled" }, true)).toEqual({ issue: false, revoke: true });
    expect(driverLinkOffers(active, { ...open, billing_status: "paid" }, true)).toEqual({ issue: false, revoke: true });
    expect(driverLinkOffers(active, open, false)).toEqual({ issue: false, revoke: false });
  });

  it("counts files", () => {
    expect([0, 1, 2].map(filesCount)).toEqual(["No files yet", "1 file", "2 files"]);
  });
});
