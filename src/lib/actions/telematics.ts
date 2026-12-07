"use server";

// Settings → Telematics actions. Each starts with assertModule("admin",
// "edit") before it reads the form; the room is always the session's.
//
// The connection row is written with the user's client in the columns clients
// may write (provider, config, is_enabled, auto_import, video_library_url; organization_id on insert). The
// token goes to Vault through putRoomToken, and the sync state is cleared
// through resetSyncState (both service-only, in src/lib/telematics/). Order:
// row first (optimistically locked on what the form showed, see writeExisting),
// token after, reset last, then the audit.
//
// The token never comes back: the refill values leave it out
// (safeFormValues), the audit carries only token_changed, errors are fixed
// codes, and nothing here logs the form or the parsed value.

import { revalidatePath } from "next/cache";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { assertRoom, ROOM_FIELD, roomChanged } from "@/lib/auth/room";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { insertRecord, updateRecord } from "@/lib/masterdata/mutate";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { runFleetImport, type ImportInsertResult } from "@/lib/telematics/fleet-import";
import { getMatchSummary, probeRoomConnection, readSyncGate } from "@/lib/telematics/queries";
import { clearRoom } from "@/lib/telematics/screen-cache";
import { hasRoomToken, putRoomToken, resetSyncState, restartPositionsFeed, saveCapabilities } from "@/lib/telematics/secrets";
import { connectionVersion, parseConnectionForm, safeFormValues, syncRefusalCode, type SyncRunSummary } from "@/lib/telematics/settings";
import { syncRoomNow } from "@/lib/telematics/sync-server";
import type { CapabilityReport, TelematicsErrorCode, TelematicsProvider } from "@/lib/telematics/types";
import { TRUCKS_TABLE } from "@/lib/trucks/model";

const PATH = "/settings/telematics";
const ENTITY = "telematics_connection";

type ConnectionRow = {
  id: string;
  provider: TelematicsProvider;
  config: { baseUrl?: string } | null;
  is_enabled: boolean;
  auto_import: boolean;
  video_library_url: string | null;
  updated_at: string;
};

/** Audits one change of the connection; false when the audit row could not be written. */
async function audit(organizationId: string, entityId: string, action: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId, action, payload });
    return true;
  } catch {
    return false;
  }
}

type Written = { id: string; updated_at: string };

/** Attempts of the guarded connection write while only updated_at moved (fix round 1, ruling 6). */
const WRITE_ATTEMPTS = 3;

/**
 * Clears the room's sync state, retried once (fix round 1, ruling 2); false
 * when both tries failed. The user is then told to paste the token again and
 * save: a token paste always resets.
 */
async function resetTwice(org: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      await resetSyncState(org);
      return true;
    } catch {
      // try once more
    }
  }
  return false;
}
/**
 * Clears the room's positions feed cursor (restartPositionsFeed), retried
 * once; false when both tries failed. After a truck's link changes, so the
 * next sync reads every vehicle's latest position (a parked, newly linked
 * truck would otherwise wait for its vehicle to report again).
 */
async function restartFeedTwice(org: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      await restartPositionsFeed(org);
      return true;
    } catch {
      // try once more
    }
  }
  return false;
}

type WriteOutcome = { kind: "stale" } | { kind: "failed"; code: string } | { kind: "written"; row: Written; before: ConnectionRow };

/**
 * The guarded write of the existing row. The posted `version` (what the form
 * showed: provider, base URL, Enabled) must still be the row's; the update is
 * then bound to the updated_at just read, so a save that commits in between
 * is caught. Every sync also bumps updated_at (claim and finish write the
 * row), so while only that moved the write is tried again, at most
 * WRITE_ATTEMPTS times in all; a change of the version itself is stale_record.
 */
async function writeExisting(
  supabase: Awaited<ReturnType<typeof createClient>>,
  org: string,
  posted: string,
  current: ConnectionRow,
  patch: Record<string, unknown>,
): Promise<WriteOutcome> {
  let cur = current;
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    if (posted !== connectionVersion(org, cur)) return { kind: "stale" };
    const { data, error } = await supabase
      .from("telematics_connections")
      .update(patch)
      .eq("organization_id", org)
      .eq("updated_at", cur.updated_at)
      .select("id, updated_at");
    if (error) return { kind: "failed", code: error.code === "42501" ? "forbidden" : error.code === "23514" ? "invalid_input" : "save_failed" };
    if (data && data.length === 1) return { kind: "written", row: data[0] as Written, before: cur };
    const again = await readConnection(supabase, org);
    if (!again.ok) return { kind: "failed", code: "save_failed" };
    if (!again.row) return { kind: "stale" };
    cur = again.row;
  }
  return { kind: "stale" };
}

async function readConnection(supabase: Awaited<ReturnType<typeof createClient>>, org: string): Promise<{ ok: true; row: ConnectionRow | null } | { ok: false }> {
  const { data, error } = await supabase
    .from("telematics_connections")
    .select("id, provider, config, is_enabled, auto_import, video_library_url, updated_at")
    .eq("organization_id", org)
    .maybeSingle<ConnectionRow>();
  return error ? { ok: false } : { ok: true, row: data ?? null };
}

/**
 * Saves the room's connection: provider, region (base URL), Enabled, "Add new
 * vehicles automatically" and, when pasted, a new token (empty keeps the
 * saved one). Posts `version`
 * (connectionVersion of the room and the row the page showed). Samsara
 * cannot be switched on without a token, typed or saved.
 */
export async function saveTelematicsConnection(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = safeFormValues(form);
  const parsed = parseConnectionForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const posted = form.get("version");
  if (typeof posted !== "string") return { error: "invalid_input", values };

  const org = s.organization.id;
  const { provider, baseUrl, isEnabled, autoImport, token, videoLibraryUrl } = parsed.value;
  const config = baseUrl === null ? {} : { baseUrl };

  // Samsara on needs a token: one typed now or one already saved (fix wave C-5). Off, it may wait for one.
  if (provider === "samsara" && isEnabled && token === null) {
    let saved: boolean;
    try {
      saved = await hasRoomToken(org);
    } catch {
      return { error: "save_failed", values };
    }
    if (!saved) return { fieldErrors: { token: "telematics_token_required" }, values };
  }

  const supabase = await createClient();

  const read = await readConnection(supabase, org);
  if (!read.ok) return { error: "save_failed", values };
  const current = read.row;

  // Turning the automatic import on creates trucks without anyone pressing "Add trucks", so it needs the same
  // right as that button (trucks: edit) on top of admin: edit. Leaving it on, or turning it off, does not.
  // The database trigger guard_telematics_auto_import (migration 0017) refuses the same change.
  if (autoImport && current?.auto_import !== true && !hasModuleAccess(s, "trucks", "edit")) {
    return { fieldErrors: { auto_import: "auto_import_needs_trucks_edit" }, values };
  }

  // 1. The row: insert the first one, else the guarded update (a token-only save
  //    writes the row too, so a second tab's change is caught before the token).
  let row: Written;
  let created = false;
  let reset = false;
  if (!current) {
    if (posted !== connectionVersion(org, null)) return { error: "stale_record", values };
    const { data, error } = await supabase
      .from("telematics_connections")
      .insert({ organization_id: org, provider, config, is_enabled: isEnabled, auto_import: autoImport, video_library_url: videoLibraryUrl })
      .select("id, updated_at")
      .single<Written>();
    if (error || !data) return { error: error?.code === "23505" ? "stale_record" : error?.code === "42501" ? "forbidden" : "save_failed", values };
    row = data;
    created = true;
  } else {
    if (posted !== connectionVersion(org, current)) return { error: "stale_record", values };
    const unchanged =
      current.provider === provider && (current.config?.baseUrl ?? "") === (baseUrl ?? "") && current.is_enabled === isEnabled &&
      current.auto_import === autoImport &&
      (current.video_library_url ?? null) === videoLibraryUrl;
    if (unchanged && token === null) return { saved: { id: current.id, updatedAt: current.updated_at } };
    const w = await writeExisting(supabase, org, posted, current, {
      provider,
      config,
      is_enabled: isEnabled,
      auto_import: autoImport,
      video_library_url: videoLibraryUrl,
    });
    if (w.kind === "stale") return { error: "stale_record", values };
    if (w.kind === "failed") return { error: w.code, values };
    row = w.row;
    reset = w.before.provider !== provider || (w.before.config?.baseUrl ?? "") !== (baseUrl ?? "");
  }
  const connectionChanged = reset;
  const saved = { id: row.id, updatedAt: row.updated_at };
  revalidatePath(PATH);

  // 2. The token, only after the row is saved.
  let tokenFailed = false;
  if (token !== null) {
    try {
      await putRoomToken(org, token);
      // Always, on a new row too: a cron run may have claimed between the insert and the token (ruling 3).
      reset = true;
    } catch {
      tokenFailed = true;
      reset = false;
    }
  }

  // The screen's held vehicle list belonged to the old provider, region or token.
  if (connectionChanged || (token !== null && !tokenFailed)) clearRoom(org);

  // 3. The reset, only after both writes: a sync that claimed in between is dropped.
  const resetFailed = reset ? !(await resetTwice(org)) : false;

  // 4. The audit: what changed, never the token.
  const audited = await audit(org, row.id, created ? "create" : "update", {
    provider,
    is_enabled: isEnabled,
    auto_import: autoImport,
    base_url: baseUrl,
    video_library_url: videoLibraryUrl,
    token_changed: token !== null && !tokenFailed,
  });
  if (tokenFailed) return { error: "telematics_token_save_failed", saved, values };
  if (!audited) return { error: "audit_failed", saved, values };
  if (resetFailed) return { error: "telematics_reset_failed", saved, values };
  return { saved };
}

/**
 * Removes the room's saved token (a separate, confirmed control; an empty
 * token field keeps it). A Samsara connection that is on is turned off in
 * the same save, and the audit says both. Posts the connection's `version`.
 */
export async function removeTelematicsToken(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const posted = form.get("version");
  if (typeof posted !== "string" || posted === "") return { error: "invalid_input" };
  const org = s.organization.id;
  const supabase = await createClient();
  const read = await readConnection(supabase, org);
  if (!read.ok) return { error: "save_failed" };
  if (!read.row) return { error: "stale_record" };
  // The row is written under the version check first, so a second tab's change is not overridden.
  // Samsara on needs a token (fix wave C-5), so removing it turns Samsara off in the same write (stream P, P-3).
  const turnOff = read.row.provider === "samsara" && read.row.is_enabled;
  const w = await writeExisting(supabase, org, posted, read.row, { is_enabled: turnOff ? false : read.row.is_enabled });
  if (w.kind === "stale") return { error: "stale_record" };
  if (w.kind === "failed") return { error: w.code };
  const saved = { id: w.row.id, updatedAt: w.row.updated_at };
  revalidatePath(PATH);
  try {
    await putRoomToken(org, null);
  } catch {
    if (!turnOff) return { error: "telematics_token_remove_failed", saved };
    // The turn-off is written: audit it and say so (fix round 1, ruling 2); a retry records the removal.
    await audit(org, w.row.id, "update", { is_enabled: false, token_removed: false });
    return { error: "telematics_token_remove_failed_turned_off", saved };
  }
  clearRoom(org);
  const resetFailed = !(await resetTwice(org));
  if (!(await audit(org, w.row.id, "update", turnOff ? { token_removed: true, is_enabled: false } : { token_removed: true }))) return { error: "audit_failed", saved };
  if (resetFailed) return { error: "telematics_reset_failed", saved };
  return { saved };
}

export type TestState = {
  provider?: TelematicsProvider;
  report?: CapabilityReport;
  error?: TelematicsErrorCode | "not_configured" | "audit_failed" | "wait" | "test_cooldown";
  /** With "wait": until when the provider asked us to wait (ISO). */
  waitUntil?: string;
};

/** "Test connection": checks the saved connection and token (save first), stores and audits the report. */
export async function testTelematicsConnection(roomId: string): Promise<TestState> {
  const s = await assertModule("admin", "edit");
  assertRoom(s, roomId);
  const org = s.organization.id;
  const r = await probeRoomConnection(org);
  if (!r.provider) return { error: r.error };
  // Refused before any provider call: nothing to store or audit.
  if ("error" in r && r.error === "wait") return { provider: r.provider, error: "wait", waitUntil: r.waitUntil };
  if ("error" in r && r.error === "test_cooldown") return { provider: r.provider, error: "test_cooldown" };
  if ("report" in r) {
    try {
      // Only onto the connection that was probed: a save in between makes it zero rows (ruling 5).
      await saveCapabilities(org, r.report, r.probed);
    } catch {
      // The report is still shown; the stored one updates with the next sync.
    }
    revalidatePath(PATH);
    const ok = await audit(org, org, "test", { provider: r.provider, vehicles: r.report.vehicles, gps: r.report.gps, hos: r.report.hos });
    return ok ? { provider: r.provider, report: r.report } : { provider: r.provider, report: r.report, error: "audit_failed" };
  }
  const ok = await audit(org, org, "test", { provider: r.provider, error: r.error });
  return ok ? { provider: r.provider, error: r.error } : { provider: r.provider, error: "audit_failed" };
}

/** The fields the match table posts; ROOM_FIELD is checked (roomChanged) before this list is. */
const TRUCK_ID_FIELDS = new Set(["id", "external_vehicle_id", "updated_at", ROOM_FIELD]);
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const EXTERNAL_ID_MAX = 64;

/**
 * Sets (or with "" clears) one truck's telematics vehicle id, from the match
 * table. Only `id`, `external_vehicle_id` and `updated_at` may be posted; the
 * truck must be in the session's room (updateRecord reads and writes it with
 * `.eq("organization_id", room)`), and only that column is written.
 */
export async function setTruckExternalId(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  if (Object.keys(values).some((k) => !TRUCK_ID_FIELDS.has(k))) return { error: "invalid_input", values };
  const id = values.id ?? "";
  const updatedAt = values.updated_at ?? "";
  if (!isUuid(id) || updatedAt === "") return { error: "invalid_input", values };
  const ext = (values.external_vehicle_id ?? "").trim();
  if (ext.length > EXTERNAL_ID_MAX) return { fieldErrors: { external_vehicle_id: "too_long" }, values };
  if (CONTROL.test(ext)) return { fieldErrors: { external_vehicle_id: "invalid" }, values };

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  // An archived truck is not offered by the screen; a crafted post is refused the same way (ruling 4).
  const { data: truck, error: truckError } = await ctx.supabase
    .from("trucks")
    .select("id, archived_at, external_vehicle_id")
    .eq("id", id)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle<{ id: string; archived_at: string | null; external_vehicle_id: string | null }>();
  if (truckError) return { error: "save_failed", values };
  if (!truck || truck.archived_at !== null) return { error: "not_found", values };
  const next = ext === "" ? null : ext;
  const result = await updateRecord(ctx, TRUCKS_TABLE, id, updatedAt, { external_vehicle_id: next });
  // The link changed (saved, even if its audit failed): the next sync reads every vehicle's latest position.
  const linked = (result.ok || result.state.saved !== undefined) && (truck.external_vehicle_id ?? null) !== next;
  const restartFailed = linked ? !(await restartFeedTwice(ctx.organizationId)) : false;
  if (!result.ok) {
    if (result.state.saved) revalidatePath(PATH);
    return { ...result.state, values };
  }
  revalidatePath(PATH);
  revalidatePath("/trucks");
  return restartFailed ? { error: "telematics_feed_restart_failed" } : {};
}

export type AddTrucksState = {
  error?: string;
  /** Trucks created by this run. */
  added?: number;
  /** Vehicles left out: by the plan, or because a truck took the unit, VIN or vehicle id meanwhile. */
  skipped?: number;
};

/** The only field the "Add trucks" form posts: the provider's list is read here, never taken from the browser. */
const ADD_TRUCKS_FIELDS = new Set([ROOM_FIELD]);

/**
 * "Add N trucks": creates a truck for each unmatched, unambiguous provider
 * vehicle the plan allows (fleet-import.ts), linked by external_vehicle_id,
 * status active, ownership the table's default. The vehicle list is read
 * again here (getMatchSummary, the room's held or live list) and re-planned
 * against the room's current trucks. Each truck goes through insertRecord
 * with the user's client (RLS: trucks edit; its own "create" audit row), one
 * by one, so a unit, VIN or vehicle id another save took meanwhile skips that
 * vehicle and the rest are still added. When any truck was created the feed
 * is restarted (its new links get positions on the next sync), and one audit
 * row on the connection records the counts and the new truck ids.
 */
export async function addTrucksFromProvider(_prev: AddTrucksState, form: FormData): Promise<AddTrucksState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  if ([...form.keys()].some((k) => !ADD_TRUCKS_FIELDS.has(k))) return { error: "invalid_input" };
  // The trucks are written under RLS, which asks for trucks: edit.
  if (!hasModuleAccess(s, "trucks", "edit")) return { error: "forbidden" };
  const org = s.organization.id;

  let data: Awaited<ReturnType<typeof getMatchSummary>>;
  try {
    data = await getMatchSummary(org);
  } catch {
    data = { error: "internal" };
  }
  if ("error" in data) return { error: data.error === "wait" ? "telematics_wait" : data.error === "not_configured" ? "telematics_not_configured" : "telematics_trucks_provider_error" };
  const plan = data.importPlan;
  if (plan.create.length === 0) return { error: "telematics_import_nothing", added: 0, skipped: plan.skipped.length };

  const ctx = { supabase: await createClient(), organizationId: org };
  // The one import core (fleet-import.ts), shared with the sweep's automatic import; only the row's insert is this action's.
  const insert = async (values: Record<string, string | number | null>): Promise<ImportInsertResult> => {
    const r = await insertRecord(ctx, TRUCKS_TABLE, values);
    if (r.ok) return { kind: "created", id: r.id };
    // Written, but its own history row failed.
    if (r.state.saved) return { kind: "created", id: r.state.saved.id, auditFailed: true };
    // A unit, VIN or vehicle id taken since the plan was made (unique index), or a value the table refused.
    if (r.state.fieldErrors) return { kind: "taken" };
    // forbidden, save_failed: the next rows would fail the same way.
    return { kind: "failed", code: r.state.error ?? "save_failed" };
  };
  const run = await runFleetImport(plan, insert);
  const { created, skipped, failure } = run;
  const truckAuditFailed = run.auditFailed;
  if (created.length === 0) return { error: failure ?? "telematics_import_nothing", added: 0, skipped };

  revalidatePath(PATH);
  revalidatePath("/trucks");
  const restartFailed = !(await restartFeedTwice(org));
  const audited = await audit(org, org, "import_trucks", { created: created.length, skipped, truck_ids: created });
  const state: AddTrucksState = { added: created.length, skipped };
  if (failure) return { ...state, error: failure };
  if (!audited || truckAuditFailed) return { ...state, error: "audit_failed" };
  if (restartFailed) return { ...state, error: "telematics_feed_restart_failed" };
  return state;
}

/**
 * "Sync now": the manual claim (20-second cooldown, the server decides). A
 * refused claim is `error` with the code of its reason; a run that held the
 * claim is `result` (and audited), whether it succeeded or not.
 */
export async function syncTelematicsNow(roomId: string): Promise<{ result?: SyncRunSummary; error?: string }> {
  const s = await assertModule("admin", "edit");
  assertRoom(s, roomId);
  const org = s.organization.id;
  const r = await syncRoomNow(org);
  if (r.skipped === "not_claimed") {
    try {
      return { error: syncRefusalCode(await readSyncGate(org), new Date()) };
    } catch {
      // The gate unread: whether the last attempt worked is unknown, so no sync is claimed (R-9).
      return { error: "telematics_cooldown_tried" };
    }
  }
  if (r.skipped) return { error: "telematics_internal" };

  const result: SyncRunSummary = { ok: r.ok, positions: r.positions, clocks: r.clocks };
  if (!r.ok) result.code = r.code ?? "internal";
  revalidatePath(PATH);
  const ok = await audit(org, org, "sync", { ok: r.ok, positions: r.positions, clocks: r.clocks, code: r.ok ? null : result.code });
  return ok ? { result } : { result, error: "audit_failed" };
}
