import "server-only";
import { isUuid } from "@/lib/shell/choices";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { DriverPayItemRow, DriverPayTerms, PayrollLoadOption, PayrollUnsettledRow, SettlementLine, SettlementListRow } from "@/types/database";
import { DRIVER_RECENT_SETTLEMENTS } from "./model";
import type { ShownLine } from "./sheet";

// Reads of the payroll screens (Phase 10), as the signed-in user: the views'
// own gates (payroll:view) and RLS apply. Every read is bound to the active
// room (.eq("organization_id", …) or p_org), lists are read page by page in
// an explicit order ending in the id. A failed read throws (the page's error
// boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[payroll] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}
const failed = (what: string) => (e: unknown) => fail(what, { message: e instanceof Error ? e.message : String(e) });

/** Every settlement of a week (every state), by driver number. A week has one live settlement per driver at most. */
export async function getWeekSettlements(organizationId: string, week: string): Promise<SettlementListRow[]> {
  const supabase = await createClient();
  return readAll<SettlementListRow>((from, to) =>
    supabase
      .from("driver_settlement_list")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("week_start", week)
      .order("driver_number", { ascending: true })
      .order("status_rank", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: SettlementListRow[] | null; error: { message: string } | null }>,
  ).catch(failed("week settlements read"));
}

/** The drivers of the week with something to pay and no settlement yet ("Not built", "No pay terms"). */
export async function getUnsettled(organizationId: string, week: string): Promise<PayrollUnsettledRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("payroll_unsettled", { p_org: organizationId, p_week_start: week });
  if (error) fail("unsettled drivers read", error);
  return (data ?? []) as PayrollUnsettledRow[];
}

/** One settlement of the room; null when it is not there. */
export async function getSettlement(organizationId: string, id: string): Promise<SettlementListRow | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("driver_settlement_list").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("settlement read", error);
  return (data as SettlementListRow | null) ?? null;
}

/** A settlement's lines in their order; a one-off line with its amount's day (`item_on`). */
export async function getSettlementLines(organizationId: string, id: string): Promise<ShownLine[]> {
  if (!isUuid(id)) return [];
  const supabase = await createClient();
  const lines = await readAll<SettlementLine>((from, to) =>
    supabase
      .from("driver_settlement_lines")
      .select("id, organization_id, settlement_id, sequence, kind, load_id, pay_item_id, load_number, route, delivered_on, description, quantity, rate_cents, pay_percent, base_cents, amount_cents, is_live")
      .eq("organization_id", organizationId)
      .eq("settlement_id", id)
      .order("sequence", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: SettlementLine[] | null; error: { message: string } | null }>,
  ).catch(failed("settlement lines read"));
  const itemIds = [...new Set(lines.map((l) => l.pay_item_id).filter((x): x is string => x !== null))];
  const days = new Map<string, string>();
  for (let i = 0; i < itemIds.length; i += 200) {
    const chunk = itemIds.slice(i, i + 200);
    const { data, error } = await supabase.from("driver_pay_items").select("id, item_on").eq("organization_id", organizationId).in("id", chunk).order("id").limit(chunk.length);
    if (error) fail("settlement item days read", error);
    for (const r of (data ?? []) as { id: string; item_on: string }[]) days.set(r.id, r.item_on);
  }
  return lines.map((l) => ({ ...l, item_on: l.pay_item_id ? (days.get(l.pay_item_id) ?? null) : null }));
}

/** Every live settlement of a week with its lines, for the combined print. */
export async function getWeekSheets(organizationId: string, week: string): Promise<{ settlement: SettlementListRow; lines: ShownLine[] }[]> {
  const rows = (await getWeekSettlements(organizationId, week)).filter((s) => s.status !== "void");
  const out: { settlement: SettlementListRow; lines: ShownLine[] }[] = [];
  for (const s of rows) out.push({ settlement: s, lines: await getSettlementLines(organizationId, s.id) });
  return out;
}

export type DriverPay = {
  terms: DriverPayTerms | null;
  /** Items waiting for a settlement, oldest first. */
  pending: DriverPayItemRow[];
  escrowBalance: number;
  recent: SettlementListRow[];
};

/** The Pay section of a driver's card: terms, waiting items, escrow balance, the latest settlements. */
export async function getDriverPay(organizationId: string, driverId: string): Promise<DriverPay> {
  if (!isUuid(driverId)) return { terms: null, pending: [], escrowBalance: 0, recent: [] };
  const supabase = await createClient();
  const terms = await supabase.from("driver_pay_terms").select("*").eq("organization_id", organizationId).eq("driver_id", driverId).maybeSingle();
  if (terms.error) fail("pay terms read", terms.error);
  const pending = await readAll<DriverPayItemRow>((from, to) =>
    supabase
      .from("driver_pay_item_list")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("driver_id", driverId)
      .is("settlement_id", null)
      .is("archived_at", null)
      .order("item_on", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: DriverPayItemRow[] | null; error: { message: string } | null }>,
  ).catch(failed("pending pay items read"));
  const balance = await supabase.rpc("driver_escrow_balance", { p_org: organizationId, p_driver_id: driverId });
  if (balance.error) fail("escrow balance read", balance.error);
  const recent = await supabase
    .from("driver_settlement_list")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("driver_id", driverId)
    .order("week_start", { ascending: false })
    .order("status_rank", { ascending: true })
    .order("id", { ascending: true })
    .limit(DRIVER_RECENT_SETTLEMENTS);
  if (recent.error) fail("recent settlements read", recent.error);
  return {
    terms: (terms.data as DriverPayTerms | null) ?? null,
    pending,
    escrowBalance: Number(balance.data ?? 0),
    recent: (recent.data ?? []) as SettlementListRow[],
  };
}

/** The driver's latest delivered or cancelled loads for the one-off form's load picker. */
export async function getPayrollLoadOptions(organizationId: string, driverId: string): Promise<PayrollLoadOption[]> {
  if (!isUuid(driverId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("payroll_load_options", { p_org: organizationId, p_driver_id: driverId });
  if (error) fail("payroll load options read", error);
  return (data ?? []) as PayrollLoadOption[];
}

/** One waiting item of the room (for archiving from the card); null when it is not there. */
export async function getPayItem(organizationId: string, id: string): Promise<DriverPayItemRow | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("driver_pay_item_list").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("pay item read", error);
  return (data as DriverPayItemRow | null) ?? null;
}
