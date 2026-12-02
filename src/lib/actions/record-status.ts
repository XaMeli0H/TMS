"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom } from "@/lib/auth/room";
import { terminationDateMissing } from "@/lib/drivers/form";
import { updateRecord } from "@/lib/masterdata/mutate";
import { errorMessage } from "@/lib/errors/messages";
import { holdingTab, isStatusEntity, STATUS_ENTITIES, type StatusEntity } from "@/lib/masterdata/status-entities";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

/** The module of `entity`; an unknown key is a crafted call (ActionError("invalid_input")), refused before the guard runs. */
function moduleOf(entity: string) {
  if (!isStatusEntity(entity)) throw new ActionError("invalid_input");
  return STATUS_ENTITIES[entity].module;
}

/**
 * The status menu in a list row (Group 2, A2): sets one record's status and nothing else, through the
 * same write as the entity's form (updateRecord: the stale check on `expectedUpdatedAt`, the audit row
 * with changes.status, the database's own refusals) and the rule the form adds for a status
 * (a terminated driver has a termination date). Answers with the tab that now holds the row; a refusal
 * is `{ ok: false, error }` with the code the form would show.
 */
export async function setRecordStatus(
  entity: StatusEntity,
  roomId: string,
  id: string,
  status: string,
  expectedUpdatedAt: string,
): Promise<{ ok: true; moved: { to: string } | null } | { ok: false; error: string }> {
  const s = await assertModule(moduleOf(entity), "edit");
  assertRoom(s, roomId);
  const cfg = STATUS_ENTITIES[entity];
  if (!isUuid(id) || typeof status !== "string" || !cfg.statuses.some((o) => o.value === status) || typeof expectedUpdatedAt !== "string" || expectedUpdatedAt === "") {
    return { ok: false, error: "invalid_input" };
  }

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  if (entity === "drivers" && terminationDateMissing(status, "")) {
    const { data, error } = await ctx.supabase.from("drivers").select("terminated_on").eq("id", id).eq("organization_id", ctx.organizationId).maybeSingle();
    if (error) {
      console.error("[record-status] driver read failed:", error.code, error.message);
      return { ok: false, error: "save_failed" };
    }
    if (!data) return { ok: false, error: "not_found" };
    if (terminationDateMissing(status, (data as { terminated_on: string | null }).terminated_on)) return { ok: false, error: "terminated_on_required" };
  }

  const result = await updateRecord(ctx, cfg.table, id, expectedUpdatedAt, { status });
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the new status.
    if (result.state.saved) revalidatePath(cfg.path);
    return { ok: false, error: result.state.error ?? Object.values(result.state.fieldErrors ?? {})[0] ?? "save_failed" };
  }
  revalidatePath(cfg.path);
  if (entity === "drivers") revalidatePath("/drivers/teams");
  const to = holdingTab(cfg.spec, { status });
  return { ok: true, moved: to === null ? null : { to } };
}

const BULK_MAX = 500;

/** The module of a bulk entity; anything but trucks and trailers is a crafted call, refused before the guard runs. */
function bulkModuleOf(entity: string) {
  if (entity !== "trucks" && entity !== "trailers") throw new ActionError("invalid_input");
  return STATUS_ENTITIES[entity].module;
}

/**
 * Several trucks or trailers to one status (Group 2, A3). Each live unit goes through updateRecord with the
 * version just read (no stale check: only the status changes, the last write wins), so every change has
 * its own audit row. Ids of another room are not found; archived units are never changed; a unit already in
 * that status is neither counted nor skipped. A refusal of one unit goes to `skipped` and does not stop
 * the rest. (The active-load refusal is raised only when archiving, so a status change cannot meet it.)
 */
export async function setStatusMany(
  entity: "trucks" | "trailers",
  roomId: string,
  ids: string[],
  status: string,
): Promise<{ changed: number; skipped: { id: string; label: string; reason: string }[] }> {
  const s = await assertModule(bulkModuleOf(entity), "edit");
  assertRoom(s, roomId);
  const cfg = STATUS_ENTITIES[entity];
  if (!Array.isArray(ids) || typeof status !== "string" || !cfg.statuses.some((o) => o.value === status)) throw new ActionError("invalid_input");
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > BULK_MAX || !unique.every(isUuid)) throw new ActionError("invalid_input");

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const cols = "id, updated_at, status, archived_at, unit_number";
  const { data, error } =
    entity === "trucks"
      ? await ctx.supabase.from("trucks").select(cols).eq("organization_id", ctx.organizationId).in("id", unique).order("id")
      : await ctx.supabase.from("trailers").select(cols).eq("organization_id", ctx.organizationId).in("id", unique).order("id");
  if (error) {
    console.error("[record-status] bulk read failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  const found = new Map((data ?? []).map((r) => [(r as { id: string }).id, r as { id: string; updated_at: string; status: string; archived_at: string | null; unit_number: string }]));
  const name = cfg.noun[0].charAt(0).toUpperCase() + cfg.noun[0].slice(1);
  const skipped: { id: string; label: string; reason: string }[] = [];
  let changed = 0;
  for (const id of unique) {
    const row = found.get(id);
    if (!row) {
      skipped.push({ id, label: id, reason: "not found" });
      continue;
    }
    const label = `${name} ${row.unit_number}`;
    if (row.archived_at !== null) {
      skipped.push({ id, label, reason: "archived" });
      continue;
    }
    if (row.status === status) continue;
    const result = await updateRecord(ctx, cfg.table, id, row.updated_at, { status });
    if (result.ok) changed += 1;
    else skipped.push({ id, label, reason: errorMessage(result.state.error ?? Object.values(result.state.fieldErrors ?? {})[0] ?? "save_failed") });
  }
  revalidatePath(cfg.path);
  return { changed, skipped };
}
