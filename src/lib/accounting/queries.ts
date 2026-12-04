import "server-only";
import { searchOr } from "@/lib/grid/search";
import { isUuid } from "@/lib/shell/choices";
import { readAll, readPage } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { AccountingReadyRow, AccountingSettings, InvoiceLine, InvoiceListRow, LoadInvoiceSummary } from "@/types/database";
import type { InvoiceCsvRow } from "./csv";
import type { FactorCsvRow } from "./factor-csv";
import type { QboInvoice, QboLine } from "./qbo";
import { ACCOUNTING_PAGE_SIZE, ACCOUNTING_TABS, TAB_STATUS, type AccountingTab, isLoadsTab, type InvoiceTab } from "./model";
import { tabTotals, type TabTotals } from "./totals";

// Reads of the accounting screens (Phase 5), as the signed-in user: the
// views' own gates (accounting:view; load_invoice_summary loads:view) and RLS
// apply. Every read is bound to the active room (.eq("organization_id", …)),
// lists are paged with an explicit order ending in the id, and growing tables
// read in full go through readAll. A failed read throws (the page's error
// boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[accounting] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}


/** Search: the invoice or load number, the customer, the customer's reference. */
const INVOICE_SEARCH = ["invoice_number", "load_number", "customer_name", "customer_ref"] as const;
const READY_SEARCH = ["load_number", "customer_name", "customer_ref"] as const;

export type AccountingPage<Row> = { rows: Row[]; total: number; page: number; pageSize: number };

/** An empty text[] in PostgREST: the load misses no paper. */
const NO_PAPERS_MISSING = "{}";

/** One page of the Ready to bill tab: delivered loads in ready_to_bill, the longest waiting first; `papersComplete`: only those missing no paper. */
export async function getReadyToBill(organizationId: string, opts: { q?: string; page?: number; papersComplete?: boolean } = {}): Promise<AccountingPage<AccountingReadyRow>> {
  const supabase = await createClient();
  const or = searchOr(opts.q ?? "", READY_SEARCH);
  const r = await readPage(opts.page ?? 1, ACCOUNTING_PAGE_SIZE, (from, to) => {
    let query = supabase.from("accounting_ready_list").select("*", { count: "exact" }).eq("organization_id", organizationId);
    if (or) query = query.or(or);
    if (opts.papersComplete) query = query.eq("documents_missing", NO_PAPERS_MISSING);
    return query.order("delivered_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
  });
  if (r.error) fail("ready to bill read", r.error);
  return { rows: r.rows as AccountingReadyRow[], total: r.total, page: r.page, pageSize: ACCOUNTING_PAGE_SIZE };
}

/** One page of an invoice tab (Billed: issued; Paid; Void), the newest invoice first. */
export async function getInvoices(organizationId: string, tab: InvoiceTab, opts: { q?: string; page?: number; notExported?: boolean; factored?: "yes" | "no" | null } = {}): Promise<AccountingPage<InvoiceListRow>> {
  const supabase = await createClient();
  const or = searchOr(opts.q ?? "", INVOICE_SEARCH);
  const r = await readPage(opts.page ?? 1, ACCOUNTING_PAGE_SIZE, (from, to) => {
    let query = supabase.from("invoice_list").select("*", { count: "exact" }).eq("organization_id", organizationId).eq("status", TAB_STATUS[tab]);
    if (or) query = query.or(or);
    if (opts.notExported) query = query.is("qbo_exported_at", null);
    if (opts.factored) query = opts.factored === "yes" ? query.not("factored_on", "is", null) : query.is("factored_on", null);
    return query.order("issued_on", { ascending: false }).order("invoice_number", { ascending: false }).order("id", { ascending: true }).range(from, to);
  });
  if (r.error) fail("invoices read", r.error);
  return { rows: r.rows as InvoiceListRow[], total: r.total, page: r.page, pageSize: ACCOUNTING_PAGE_SIZE };
}

/** Loads ready to bill that miss no paper: the tab's count and the menu's number. */
export async function getPapersCompleteCount(organizationId: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("accounting_ready_list")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("documents_missing", NO_PAPERS_MISSING);
  if (error) fail("papers count", error);
  return count ?? 0;
}

/** How many rows each tab holds (the tab labels), without a search. */
export async function getAccountingTabCounts(organizationId: string): Promise<Record<AccountingTab, number>> {
  const supabase = await createClient();
  const out = {} as Record<AccountingTab, number>;
  for (const { key } of ACCOUNTING_TABS) {
    if (key === "papers") {
      out[key] = await getPapersCompleteCount(organizationId);
      continue;
    }
    const { count, error } =
      key === "ready"
        ? await supabase.from("accounting_ready_list").select("id", { count: "exact", head: true }).eq("organization_id", organizationId)
        : await supabase.from("invoice_list").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", TAB_STATUS[key]);
    if (error) fail(`${key} count`, error);
    out[key] = count ?? 0;
  }
  return out;
}

/**
 * The totals line of a tab with its search, over every row (not one page):
 * count and sum in cents, and for Billed how many and how much is overdue
 * `today` (todayIn of the room).
 */
export async function getAccountingTotals(organizationId: string, tab: AccountingTab, today: string, opts: { q?: string; notExported?: boolean; factored?: "yes" | "no" | null } = {}): Promise<TabTotals> {
  const supabase = await createClient();
  if (isLoadsTab(tab)) {
    const or = searchOr(opts.q ?? "", READY_SEARCH);
    const rows = await readAll<{ total_cents: number }>((from, to) => {
      let q = supabase.from("accounting_ready_list").select("id, total_cents").eq("organization_id", organizationId);
      if (or) q = q.or(or);
      if (tab === "papers") q = q.eq("documents_missing", NO_PAPERS_MISSING);
      return q.order("id", { ascending: true }).range(from, to);
    }).catch((e: unknown) => fail("ready totals read", { message: e instanceof Error ? e.message : String(e) }));
    return tabTotals(rows, today);
  }
  const or = searchOr(opts.q ?? "", INVOICE_SEARCH);
  const rows = await readAll<Pick<InvoiceListRow, "total_cents" | "status" | "due_on">>((from, to) => {
    let q = supabase.from("invoice_list").select("id, total_cents, status, due_on").eq("organization_id", organizationId).eq("status", TAB_STATUS[tab]);
    if (or) q = q.or(or);
    if (opts.notExported) q = q.is("qbo_exported_at", null);
    if (opts.factored) q = opts.factored === "yes" ? q.not("factored_on", "is", null) : q.is("factored_on", null);
    return q.order("id", { ascending: true }).range(from, to);
  }).catch((e: unknown) => fail("invoice totals read", { message: e instanceof Error ? e.message : String(e) }));
  return tabTotals(rows, today);
}

const CSV_COLUMNS = "id, invoice_number, customer_name, load_number, customer_ref, issued_on, due_on, total_cents, status, paid_on, paid_cents, payment_method, payment_reference";

/** Every invoice of an invoice tab with its search, for the CSV export, in the tab's order. */
export async function getInvoicesForExport(organizationId: string, tab: InvoiceTab, opts: { q?: string; notExported?: boolean; factored?: "yes" | "no" | null } = {}): Promise<InvoiceCsvRow[]> {
  const supabase = await createClient();
  const or = searchOr(opts.q ?? "", INVOICE_SEARCH);
  return readAll<InvoiceCsvRow>((from, to) => {
    let q = supabase.from("invoice_list").select(CSV_COLUMNS).eq("organization_id", organizationId).eq("status", TAB_STATUS[tab]);
    if (or) q = q.or(or);
    if (opts.notExported) q = q.is("qbo_exported_at", null);
    if (opts.factored) q = opts.factored === "yes" ? q.not("factored_on", "is", null) : q.is("factored_on", null);
    return q
      .order("issued_on", { ascending: false })
      .order("invoice_number", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: InvoiceCsvRow[] | null; error: { message: string } | null }>;
  }).catch((e: unknown) => fail("invoice export read", { message: e instanceof Error ? e.message : String(e) }));
}

const FACTOR_COLUMNS = "id, invoice_number, issued_on, due_on, customer_name, customer_mc_number, load_number, customer_ref, total_cents, factored_on, factor_fee_cents, factor_advance_cents";

/** The room's live invoices `ids` (at most 100, parseFactorIds) for the factoring file, the newest first. */
export async function getFactorCsvInvoices(organizationId: string, ids: readonly string[]): Promise<FactorCsvRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invoice_list")
    .select(FACTOR_COLUMNS)
    .eq("organization_id", organizationId)
    .neq("status", "void")
    .in("id", [...ids])
    .order("issued_on", { ascending: false })
    .order("invoice_number", { ascending: false })
    .order("id", { ascending: true });
  if (error) fail("factoring file read", error);
  return (data ?? []) as unknown as FactorCsvRow[];
}

const QBO_COLUMNS = "id, invoice_number, status, customer_name, customer_ref, load_number, issued_on, due_on, payment_terms_days, delivery_on";

/**
 * Every invoice of an invoice tab with its search (and, with `notExported`,
 * only those never put into a QuickBooks file), for the QuickBooks file, in
 * the tab's order, read page by page.
 */
export async function getQboExportInvoices(organizationId: string, tab: InvoiceTab, opts: { q?: string; notExported?: boolean; factored?: "yes" | "no" | null } = {}): Promise<QboInvoice[]> {
  const supabase = await createClient();
  const or = searchOr(opts.q ?? "", INVOICE_SEARCH);
  return readAll<QboInvoice>((from, to) => {
    let q = supabase.from("invoice_list").select(QBO_COLUMNS).eq("organization_id", organizationId).eq("status", TAB_STATUS[tab]);
    if (or) q = q.or(or);
    if (opts.notExported) q = q.is("qbo_exported_at", null);
    if (opts.factored) q = opts.factored === "yes" ? q.not("factored_on", "is", null) : q.is("factored_on", null);
    return q
      .order("issued_on", { ascending: false })
      .order("invoice_number", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: QboInvoice[] | null; error: { message: string } | null }>;
  }).catch((e: unknown) => fail("QuickBooks export read", { message: e instanceof Error ? e.message : String(e) }));
}

/** The lines of the room's invoices `invoiceIds`, by invoice, each in its order; read 100 invoices at a time, page by page. */
export async function getQboExportLines(organizationId: string, invoiceIds: readonly string[]): Promise<Map<string, QboLine[]>> {
  const supabase = await createClient();
  const out = new Map<string, QboLine[]>();
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const chunk = invoiceIds.slice(i, i + 100);
    const lines = await readAll<QboLine>((from, to) =>
      supabase
        .from("invoice_lines")
        .select("id, invoice_id, sequence, kind, description, amount_cents")
        .eq("organization_id", organizationId)
        .in("invoice_id", chunk)
        .order("invoice_id", { ascending: true })
        .order("sequence", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: QboLine[] | null; error: { message: string } | null }>,
    ).catch((e: unknown) => fail("QuickBooks lines read", { message: e instanceof Error ? e.message : String(e) }));
    for (const l of lines) out.set(l.invoice_id, [...(out.get(l.invoice_id) ?? []), l]);
  }
  return out;
}

/** One invoice of the room with its lines in order (the printed form, the dialogs); null when it is not there. */
export async function getInvoice(organizationId: string, id: string): Promise<{ invoice: InvoiceListRow; lines: InvoiceLine[] } | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("invoice_list").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("invoice read", error);
  if (!data) return null;
  // One line per charge of the load: at most 20 (MAX_CHARGES).
  const lines = await supabase.from("invoice_lines").select("*").eq("organization_id", organizationId).eq("invoice_id", id).order("sequence").limit(100);
  if (lines.error) fail("invoice lines read", lines.error);
  return { invoice: data as InvoiceListRow, lines: (lines.data ?? []) as InvoiceLine[] };
}

/** The room's accounting settings; null before the first save. */
export async function getAccountingSettings(organizationId: string): Promise<AccountingSettings | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("accounting_settings").select("*").eq("organization_id", organizationId).maybeSingle();
  if (error) fail("accounting settings read", error);
  return (data as AccountingSettings | null) ?? null;
}

/** A load's invoices for its card (loads:view), the newest first; the live one, if any, is the first not void. */
export async function getLoadInvoices(organizationId: string, loadId: string): Promise<LoadInvoiceSummary[]> {
  if (!isUuid(loadId)) return [];
  const supabase = await createClient();
  // A load gets a new invoice only after a void: a handful per load.
  const { data, error } = await supabase
    .from("load_invoice_summary")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("load_id", loadId)
    .order("sequence", { ascending: false })
    .limit(100);
  if (error) fail("load invoices read", error);
  return (data ?? []) as LoadInvoiceSummary[];
}
