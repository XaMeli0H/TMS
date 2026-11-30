"use server";

import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { MAX_FUEL_FILE_BYTES, matchTrucks, parseFleetOneReport, type SkippedLine } from "@/lib/expenses/fuel-card";
import { EXPENSES_PATH, FUEL_IMPORT_PATH } from "@/lib/expenses/model";
import { todayIn } from "@/lib/format/datetime";
import { decodeCsv, parseCsv } from "@/lib/imports/csv";
import { isUuid } from "@/lib/shell/choices";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";

// The fuel card import (migration 0043): a Fleet One report into truck
// expenses. Every action guards with accounting edit first, writes with the
// session's room only (never a posted one) through the functions of 0043
// (they check the right again and do the whole upload in one transaction),
// and audits (audit_required_rights: fuel_import, fuel_card_unit).
// Failures are readable states; a failed audit after the write is
// "audit_failed" (the change stands).

const FUEL_IMPORT = "fuel_import";
const FUEL_UNIT = "fuel_card_unit";
/** At most this many skipped lines go back to the screen. */
const SKIPPED_SHOWN = 50;

const RAISED: ReadonlySet<string> = new Set(["fuel_lines_too_many", "fuel_line_invalid", "fuel_unit_closed", "date_in_future", "expense_date_too_old"]);

type DbError = { code?: string; message: string };

/** A database failure as a stable code; unknown → save_failed, logged. */
function dbCode(error: DbError, what: string): string {
  if (error.code === "P0001" && RAISED.has(error.message)) return error.message;
  if (error.code === "42501") return "forbidden";
  console.error(`[fuel-card] ${what} failed:`, error.code, error.message);
  return "save_failed";
}

const revalidate = () => {
  revalidatePath(FUEL_IMPORT_PATH);
  revalidatePath(EXPENSES_PATH);
  revalidatePath("/trucks");
  revalidatePath("/reports");
};

function auditFailed(what: string, e: unknown): string {
  console.error(`[fuel-card] ${what} done but not audited:`, e instanceof Error ? e.message : e);
  return "audit_failed";
}

/** One upload (the import's id); a failure after the write is "audit_failed" (the change stands). */
async function auditImport(organizationId: string, importId: string, payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: FUEL_IMPORT, entityId: importId, action: "import.applied", payload });
    return null;
  } catch (e) {
    return auditFailed(`${FUEL_IMPORT} ${importId}`, e);
  }
}

/** A unit's open lines assigned (the truck) or dismissed (the room). */
async function auditUnit(organizationId: string, entityId: string, action: "assign" | "dismiss", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: FUEL_UNIT, entityId, action, payload });
    return null;
  } catch (e) {
    return auditFailed(`${FUEL_UNIT} ${entityId} ${action}`, e);
  }
}

export type FuelImportState = {
  error?: string;
  result?: { fileName: string; created: number; unmatched: number; duplicates: number; skipped: SkippedLine[]; skippedTotal: number };
};

/** Uploads a Fleet One transaction report (CSV, field `file`). */
export async function importFuelCard(_prev: FuelImportState, form: FormData): Promise<FuelImportState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "fuel_file_missing" };
  if (file.size > MAX_FUEL_FILE_BYTES) return { error: "fuel_file_too_big" };
  const text = decodeCsv(new Uint8Array(await file.arrayBuffer()));
  if (text === null) return { error: "fuel_file_binary" };
  const parsed = parseFleetOneReport(parseCsv(text, ","), todayIn(s.timezone));
  if (!parsed.ok) return { error: parsed.error };
  const organizationId = s.organization.id;
  const supabase = await createClient();

  let trucks: { id: string; unit_number: string }[];
  try {
    trucks = await readAll<{ id: string; unit_number: string }>((from, to) =>
      supabase
        .from("trucks")
        .select("id, unit_number")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: { id: string; unit_number: string }[] | null; error: { message: string } | null }>,
    );
  } catch (e) {
    console.error("[fuel-card] trucks read failed:", e instanceof Error ? e.message : e);
    return { error: "save_failed" };
  }

  const fileName = (file.name || "report.csv").slice(0, 200);
  const { data, error } = await supabase.rpc("import_fuel_card_lines", {
    p_org: organizationId,
    p_file_name: fileName,
    p_lines: matchTrucks(parsed.lines, trucks),
  });
  if (error) return { error: dbCode(error, "import") };
  const r = data as { import_id: string; created: number; unmatched: number; duplicates: number };
  const result = {
    fileName,
    created: r.created,
    unmatched: r.unmatched,
    duplicates: r.duplicates,
    skipped: parsed.skipped.slice(0, SKIPPED_SHOWN),
    skippedTotal: parsed.skipped.length,
  };
  const failed = await auditImport(organizationId, r.import_id, {
    file_name: fileName,
    created: r.created,
    unmatched: r.unmatched,
    duplicates: r.duplicates,
    skipped: parsed.skipped.length,
  });
  revalidate();
  return failed ? { error: failed, result } : { result };
}

export type FuelUnitState = { error?: string; done?: number };

/** The posted unit label: what the report printed, at most 20 characters. */
function unitLabel(form: FormData): string | null {
  const v = form.get("unit_label");
  return typeof v === "string" && v.length <= 20 ? v : null;
}

/** Every open line of a unit label (`unit_label`) becomes an expense of a live truck (`truck_id`). */
export async function assignFuelUnit(_prev: FuelUnitState, form: FormData): Promise<FuelUnitState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const label = unitLabel(form);
  const truck = form.get("truck_id");
  if (label === null) return { error: "invalid_input" };
  if (!isUuid(truck)) return { error: "fuel_truck_missing" };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("assign_fuel_card_unit", { p_org: organizationId, p_unit_label: label, p_truck: truck.toLowerCase() });
  if (error) return { error: dbCode(error, "assign") };
  const n = data as number;
  const failed = await auditUnit(organizationId, truck.toLowerCase(), "assign", { unit_label: label, lines: n });
  revalidate();
  return failed ? { error: failed, done: n } : { done: n };
}

/** Every open line of a unit label (`unit_label`) is dismissed: never an expense. */
export async function dismissFuelUnit(_prev: FuelUnitState, form: FormData): Promise<FuelUnitState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const label = unitLabel(form);
  if (label === null) return { error: "invalid_input" };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dismiss_fuel_card_unit", { p_org: organizationId, p_unit_label: label });
  if (error) return { error: dbCode(error, "dismiss") };
  const n = data as number;
  const failed = await auditUnit(organizationId, organizationId, "dismiss", { unit_label: label, lines: n });
  revalidate();
  return failed ? { error: failed, done: n } : { done: n };
}
