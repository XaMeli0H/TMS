"use server";

import { revalidatePath } from "next/cache";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { errorMessage } from "@/lib/errors/messages";
import { US_TIMEZONES } from "@/lib/format/datetime";
import { cleanName } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Company settings of the active room: its name and time zone. For room admins
// (assertModule("admin", "edit")); the room is always the session's active room.
// enabled_modules and archiving stay with the platform admin (spec 5.3).

export type UpdateOrganizationResult = { error?: string; field?: "name" | "timezone"; saved?: boolean };

const MAX_NAME = 120;

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

export async function updateOrganization(_p: unknown, form: FormData): Promise<UpdateOrganizationResult> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: errorMessage("room_changed") };
  const name = cleanName(field(form, "name"));
  if (!name) return { error: errorMessage("company_name_required"), field: "name" };
  if (name.length > MAX_NAME) return { error: errorMessage("company_name_too_long"), field: "name" };
  const timezone = field(form, "timezone");
  if (!US_TIMEZONES.some((z) => z.value === timezone)) return { error: errorMessage("invalid_timezone"), field: "timezone" };
  // The room's updated_at as the form was opened: a room changed since then is not overwritten.
  const version = field(form, "updated_at");
  if (!version) return { error: errorMessage("invalid_input") };

  const room = s.organization;
  if (room.updated_at !== version) return { error: errorMessage("record_changed") };
  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  if (room.name !== name) [before.name, after.name] = [room.name, name];
  if (room.timezone !== timezone) [before.timezone, after.timezone] = [room.timezone, timezone];
  if (Object.keys(after).length === 0) return { saved: true };

  const supabase = await createClient();
  // Filtered on the posted version too: a change committed since this request read the room makes it a no-op.
  const { data, error } = await supabase.from("organizations").update(after).eq("id", room.id).eq("updated_at", version).select("id");
  if (error) {
    console.error("[organization] update failed:", error.code, error.message);
    return { error: errorMessage(error.code === "23514" ? "invalid_input" : "save_failed") };
  }
  if (!data || data.length !== 1) return { error: errorMessage("record_changed") };

  // The sidebar shows the room's name and every screen uses its time zone.
  revalidatePath("/", "layout");
  await recordAuditEvent({ organizationId: room.id, entityType: "organization", entityId: room.id, action: "organization.updated", payload: { before, after } });
  return { saved: true };
}
