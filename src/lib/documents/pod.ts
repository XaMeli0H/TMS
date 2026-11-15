// A load's POD at a glance (Phase 4): the rule of load_list.pod_state
// (migration 0008), for the card, which holds the documents themselves. Pure.
import type { LoadDocument, PodState } from "@/types/database";

export const POD_STATE_LABELS: Record<PodState, string> = {
  accepted: "POD ✓",
  pending: "POD pending",
  none: "No POD",
};

/** accepted when a live POD is accepted, else pending when one awaits review, else none (rejected or removed ones do not count). */
export function podState(docs: readonly Pick<LoadDocument, "kind" | "review_status" | "archived_at">[]): PodState {
  const live = docs.filter((d) => d.kind === "pod" && d.archived_at === null);
  if (live.some((d) => d.review_status === "accepted")) return "accepted";
  if (live.some((d) => d.review_status === "pending")) return "pending";
  return "none";
}
