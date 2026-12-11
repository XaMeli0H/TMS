"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "./action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { isUuid } from "@/lib/shell/choices";
import { refreshTruckPhoto, requestTruckPhoto, type PhotoRefresh } from "@/lib/telematics/photo-request";

// "Request new photo" on the live map's unit card (colleague point 16, 0052). The work is
// in src/lib/telematics/photo-request.ts; these actions guard (the planner's and live
// map's dispatch edit), check the room and the truck id, and audit the request. The
// card's check while it waits is not audited: it only picks up what was asked for.

/** Asks the truck's camera for a photo now. The error is a message code (photo_*). */
export async function requestTruckPhotoAction(roomId: string, truckId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await assertModule("dispatch", "edit");
  assertRoom(s, roomId);
  if (!isUuid(truckId)) throw new ActionError("not_found");
  const r = await requestTruckPhoto(s.organization.id, truckId, s.userId);
  if (!r.ok) return { ok: false, error: `photo_${r.code}` };
  try {
    await recordAuditEvent({ organizationId: s.organization.id, entityType: "truck", entityId: truckId, action: "truck.photo_requested", payload: {} });
  } catch (e) {
    console.error("[live] photo requested but not audited:", e instanceof Error ? e.message : e);
    return { ok: false, error: "audit_failed" };
  }
  return { ok: true };
}

/**
 * Checks the truck's open request; "fulfilled" means the card can show the new still, "no_footage" and
 * "upload_failed" that the provider refused, "no_newer" that its image is not newer than the still shown: the
 * request is closed (the card says why, the button is free).
 */
export async function refreshTruckPhotoAction(roomId: string, truckId: string): Promise<{ state: PhotoRefresh }> {
  const s = await assertModule("dispatch", "edit");
  assertRoom(s, roomId);
  if (!isUuid(truckId)) throw new ActionError("not_found");
  const state = await refreshTruckPhoto(s.organization.id, truckId);
  // Whatever closed the request changes what the card reads.
  if (state !== "pending" && state !== "stale") revalidatePath("/live");
  return { state };
}
