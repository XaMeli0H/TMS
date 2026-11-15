import type { LoadDocumentKind, LoadDocumentReviewStatus } from "@/types/database";
import { POD_STATE_LABELS, podState } from "./pod";

const doc = (kind: LoadDocumentKind, review_status: LoadDocumentReviewStatus, archived_at: string | null = null) => ({ kind, review_status, archived_at });

describe("podState (mirrors load_list.pod_state)", () => {
  it("is none without documents, or without a POD", () => {
    expect(podState([])).toBe("none");
    expect(podState([doc("bol", "accepted"), doc("rate_confirmation", "pending")])).toBe("none");
  });

  it("is none when every POD was rejected or removed", () => {
    expect(podState([doc("pod", "rejected"), doc("pod", "accepted", "2026-11-15T12:00:00Z"), doc("pod", "pending", "2026-11-15T12:00:00Z")])).toBe("none");
  });

  it("is pending while a live POD awaits review and none is accepted", () => {
    expect(podState([doc("pod", "rejected"), doc("pod", "pending")])).toBe("pending");
  });

  it("is accepted as soon as one live POD is accepted, whatever else is pending", () => {
    expect(podState([doc("pod", "pending"), doc("pod", "accepted"), doc("pod", "rejected")])).toBe("accepted");
  });

  it("labels each state for the Docs column", () => {
    expect(POD_STATE_LABELS).toEqual({ accepted: "POD ✓", pending: "POD pending", none: "No POD" });
  });
});
