import "server-only";

// "Request new photo" on the live map's unit card (colleague point 16, decision 454,
// migration 0052). Asks the provider for a road-facing image of the truck now, keeps
// one open request per truck in truck_photo_requests, and picks the image up while
// the card is open (refreshTruckPhoto); the regular sync picks it up too (sync-core).
// Callers guard first (src/lib/actions/truck-photo.ts). Every read and write names the
// room. Only codes leave this file: never a provider body, a link or the token.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { deadlineIn } from "./budget";
import { createDriver } from "./driver";
import { TelematicsError } from "./errors";
import { getRoomSecret, TOKEN_SECRET } from "./secret-store";
import { stillRows } from "./sync-plan";
import type { TelematicsConfig, TelematicsDriver, TelematicsProvider } from "./types";
import { loadSimWorld } from "./world";

/** An open request older than this shows "No photo yet" and may be asked again. */
export const PHOTO_REQUEST_STALE_MS = 30 * 60_000;
/** One button press: a short budget, the user is waiting. */
const REQUEST_BUDGET_MS = 15_000;

export type PhotoRequestCode = "already_requested" | "not_linked" | "no_permission" | "unavailable" | "rate_limited";
export type PhotoRefresh = "fulfilled" | "pending" | "stale";

/** Test seams; the app passes none. */
export interface PhotoDeps {
  admin?: SupabaseClient;
  fetch?: typeof fetch;
  now?: () => Date;
}

type OpenRequest = { id: string; requested_at: string };

async function linkedVehicle(admin: SupabaseClient, org: string, truckId: string): Promise<string | null> {
  const [truck, conn] = await Promise.all([
    admin.from("trucks").select("id, external_vehicle_id").eq("organization_id", org).eq("id", truckId).is("archived_at", null).maybeSingle<{ id: string; external_vehicle_id: string | null }>(),
    admin.from("telematics_connections").select("provider").eq("organization_id", org).maybeSingle<{ provider: TelematicsProvider }>(),
  ]);
  if (truck.error || conn.error) throw new TelematicsError("unavailable");
  if (!truck.data) return null;
  // A simulator vehicle is "sim-<truck id>" (as the sync matches it), whatever id the truck stores.
  if (conn.data?.provider === "simulator") return `sim-${truck.data.id}`;
  return truck.data.external_vehicle_id?.trim() || null;
}

async function openRequest(admin: SupabaseClient, org: string, truckId: string): Promise<OpenRequest | null> {
  const { data, error } = await admin
    .from("truck_photo_requests")
    .select("id, requested_at")
    .eq("organization_id", org)
    .eq("truck_id", truckId)
    .is("fulfilled_at", null)
    .maybeSingle<OpenRequest>();
  if (error) throw new TelematicsError("unavailable");
  return data ?? null;
}

/** The room's driver, as the sync builds it; null when the room has no enabled connection. */
async function roomDriver(admin: SupabaseClient, org: string, deps: PhotoDeps, now: () => Date): Promise<TelematicsDriver | null> {
  const { data: conn, error } = await admin
    .from("telematics_connections")
    .select("provider, config, is_enabled")
    .eq("organization_id", org)
    .maybeSingle<{ provider: TelematicsProvider; config: TelematicsConfig | null; is_enabled: boolean }>();
  if (error || !conn || !conn.is_enabled) return null;
  const token = conn.provider === "samsara" ? await getRoomSecret(admin, org, TOKEN_SECRET) : null;
  const world = conn.provider === "simulator" ? await loadSimWorld(admin, org) : undefined;
  return createDriver({ provider: conn.provider, config: conn.config ?? {} }, { token, fetch: deps.fetch, now, world, retryRateLimit: false });
}

function codeOf(e: unknown): PhotoRequestCode {
  if (e instanceof TelematicsError) {
    if (e.kind === "licence") return "no_permission";
    if (e.kind === "rate_limited") return "rate_limited";
  }
  return "unavailable";
}

/** Whole seconds: Samsara's times and our stored stamps match exactly. */
const wholeSecond = (d: Date) => new Date(Math.floor(d.getTime() / 1000) * 1000);

/**
 * Asks for a road-facing image of the truck now. One open request per truck: a fresh
 * one is already_requested; one open longer than PHOTO_REQUEST_STALE_MS is asked again
 * in place (the same row, the new retrieval and time).
 */
export async function requestTruckPhoto(organizationId: string, truckId: string, userId: string, deps: PhotoDeps = {}): Promise<{ ok: true } | { ok: false; code: PhotoRequestCode }> {
  const admin = deps.admin ?? createAdminClient();
  const now = deps.now ?? (() => new Date());
  try {
    const vehicleId = await linkedVehicle(admin, organizationId, truckId);
    if (!vehicleId) return { ok: false, code: "not_linked" };
    const open = await openRequest(admin, organizationId, truckId);
    if (open && now().getTime() - Date.parse(open.requested_at) <= PHOTO_REQUEST_STALE_MS) return { ok: false, code: "already_requested" };
    const driver = await roomDriver(admin, organizationId, deps, now);
    if (!driver?.requestCameraStill) return { ok: false, code: "unavailable" };
    const at = wholeSecond(now()).toISOString();
    const { retrievalId } = await driver.requestCameraStill({ vehicleId, at, deadline: deadlineIn(REQUEST_BUDGET_MS) });
    const fields = { external_vehicle_id: vehicleId, retrieval_id: retrievalId, requested_at: at, requested_by: userId };
    const insert = () => admin.from("truck_photo_requests").insert({ organization_id: organizationId, truck_id: truckId, ...fields });
    let { error } = open ? { error: null } : await insert();
    if (open) {
      const moved = await admin
        .from("truck_photo_requests")
        .update(fields)
        .eq("organization_id", organizationId)
        .eq("id", open.id)
        .is("fulfilled_at", null)
        .select("id");
      error = moved.error;
      // The stale request was fulfilled meanwhile (a late image arrived): this ask becomes a new open one.
      if (!error && (moved.data ?? []).length === 0) ({ error } = await insert());
    }
    // 23505: another press won the race for the one open request.
    if (error) return { ok: false, code: error.code === "23505" ? "already_requested" : "unavailable" };
    return { ok: true };
  } catch (e) {
    // The kind and the HTTP status only: an error message may quote a header or a link.
    console.error(`[photo] request failed: ${e instanceof TelematicsError ? `${e.kind}${e.status === null ? "" : `_${e.status}`}` : "unknown"}`);
    return { ok: false, code: codeOf(e) };
  }
}

/**
 * Checks the truck's open request while the card is open: a requested image taken after
 * it is stored as the truck's still and closes the request ("fulfilled"). Otherwise
 * "pending", or "stale" past PHOTO_REQUEST_STALE_MS (the request stays open). No open
 * request is "fulfilled". A failed check is "pending" (or "stale"): the next one retries.
 */
export async function refreshTruckPhoto(organizationId: string, truckId: string, deps: PhotoDeps = {}): Promise<PhotoRefresh> {
  const admin = deps.admin ?? createAdminClient();
  const now = deps.now ?? (() => new Date());
  let open: OpenRequest | null;
  try {
    open = await openRequest(admin, organizationId, truckId);
  } catch {
    return "pending";
  }
  if (!open) return "fulfilled";
  const waiting: PhotoRefresh = now().getTime() - Date.parse(open.requested_at) > PHOTO_REQUEST_STALE_MS ? "stale" : "pending";
  try {
    const vehicleId = await linkedVehicle(admin, organizationId, truckId);
    const driver = vehicleId ? await roomDriver(admin, organizationId, deps, now) : null;
    if (!vehicleId || !driver?.getCameraStills) return waiting;
    const read = await driver.getCameraStills({ vehicleIds: [vehicleId], requestedSince: { [vehicleId]: open.requested_at }, deadline: deadlineIn(REQUEST_BUDGET_MS) });
    const planned = stillRows(
      read.filter((s) => s.kind === "requested"),
      [{ truckId, externalId: vehicleId, via: "external_id" }],
      now(),
    );
    if (planned.rows.length === 0) return waiting;
    const { error: upsertError } = await admin.rpc("upsert_truck_camera_stills", { p_org: organizationId, p_rows: planned.rows });
    if (upsertError) return waiting;
    const { error } = await admin
      .from("truck_photo_requests")
      .update({ fulfilled_at: now().toISOString() })
      .eq("organization_id", organizationId)
      .eq("id", open.id)
      .is("fulfilled_at", null);
    return error ? waiting : "fulfilled";
  } catch {
    return waiting;
  }
}
