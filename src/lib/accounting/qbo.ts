// The QuickBooks Online invoice file (2026-11-17): invoices of the Accounting
// screen as the CSV that QuickBooks Online's Settings › Import data ›
// Invoices takes. One row per invoice line, each repeating its invoice's
// number, customer and dates (Intuit: "Each line item needs its own invoice
// number, customer, invoice date, due date, and item amount"). A file holds
// at most 100 invoices and 1,000 rows (Intuit's limits; the header counts as
// a row here, to be safe), so a longer selection is split into numbered files
// in the list's order.
//
// Dates are the invoice's calendar days (the room's business dates, never
// shifted) as MM/DD/YYYY; money is a plain decimal from integer cents. The
// CSV is written by src/lib/grid/csv.ts (byte-order mark, CRLF, the formula
// guard). Pure: the settings form and the Accounting screen import it.
import { toCsv } from "@/lib/grid/csv";
import type { ColumnDef } from "@/lib/grid/types";
import { CHARGE_KINDS } from "@/lib/loads/model";
import type { ChargeKind, InvoiceLine, InvoiceListRow } from "@/types/database";
import { centsToDecimal } from "./csv";
import { isCalendarDate } from "./dates";

/** Intuit's limits for one import file. */
export const QBO_MAX_INVOICES_PER_FILE = 100;
export const QBO_MAX_ROWS_PER_FILE = 1000;
/** QuickBooks keeps at most 21 characters of an invoice number. */
export const QBO_MAX_INVOICE_NUMBER = 21;
/** QuickBooks limits a customer's display name and a product/service name to 100 characters. */
export const QBO_MAX_NAME = 100;

// ── Item names (Settings › Accounting) ──────────────────────────────────────

export const QBO_LINE_KINDS: readonly ChargeKind[] = CHARGE_KINDS.map((c) => c.value);
const kindLabel = (k: ChargeKind): string => CHARGE_KINDS.find((c) => c.value === k)?.label ?? k;

/** The QuickBooks product/service of each line kind before the room names its own: the kind's label. */
export const QBO_DEFAULT_ITEM_NAMES: Readonly<Record<ChargeKind, string>> = Object.fromEntries(QBO_LINE_KINDS.map((k) => [k, kindLabel(k)])) as Record<ChargeKind, string>;

export type QboItemNames = Record<ChargeKind, string>;

/** The room's names (accounting_settings.qbo_item_names, null before the first save) with the defaults for the kinds it leaves out. */
export function qboItemNames(stored: Partial<Record<string, unknown>> | null | undefined): QboItemNames {
  const out = { ...QBO_DEFAULT_ITEM_NAMES };
  for (const k of QBO_LINE_KINDS) {
    const v = stored?.[k];
    if (typeof v === "string" && v.trim() !== "") out[k] = v.trim();
  }
  return out;
}

/** The form field of a kind's name. */
export const qboItemField = (k: ChargeKind) => `qbo_item_${k}`;

/**
 * The posted names: each trimmed; empty → the default (left out of the stored
 * object); at most 100 characters (qbo_item_name_too_long); no line breaks or
 * tabs (qbo_item_name_invalid).
 */
export function parseQboItemNames(form: FormData): { ok: true; value: Partial<Record<ChargeKind, string>> } | { ok: false; fieldErrors: Record<string, string> } {
  const value: Partial<Record<ChargeKind, string>> = {};
  const errors: Record<string, string> = {};
  for (const k of QBO_LINE_KINDS) {
    const raw = form.get(qboItemField(k));
    const v = typeof raw === "string" ? raw.trim() : "";
    if (v === "") continue;
    if (/[\r\n\t]/.test(v)) errors[qboItemField(k)] = "qbo_item_name_invalid";
    else if (v.length > QBO_MAX_NAME) errors[qboItemField(k)] = "qbo_item_name_too_long";
    else value[k] = v;
  }
  return Object.keys(errors).length > 0 ? { ok: false, fieldErrors: errors } : { ok: true, value };
}

// ── Formats ─────────────────────────────────────────────────────────────────

/** "2026-11-05" → "11/05/2026": the same calendar day, no zone involved. */
export function qboDate(day: string): string {
  if (!isCalendarDate(day)) throw new RangeError(`Invalid date: ${JSON.stringify(day)}`);
  return `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
}

/** The terms as QuickBooks names its standard ones: "Due on receipt", "Net 30". */
export const qboTerms = (days: number): string => (days === 0 ? "Due on receipt" : `Net ${days}`);

/** The memo that lets accounting find the load: "Load 2611-00012; Ref PO-4471". */
export const qboMemo = (inv: { load_number: string; customer_ref: string | null }): string =>
  inv.customer_ref ? `Load ${inv.load_number}; Ref ${inv.customer_ref}` : `Load ${inv.load_number}`;

// ── Rows ────────────────────────────────────────────────────────────────────

export type QboInvoice = Pick<
  InvoiceListRow,
  "id" | "invoice_number" | "status" | "customer_name" | "customer_ref" | "load_number" | "issued_on" | "due_on" | "payment_terms_days" | "delivery_on"
>;
export type QboLine = Pick<InvoiceLine, "invoice_id" | "sequence" | "kind" | "description" | "amount_cents">;

export type QboRow = {
  invoice_no: string;
  customer: string;
  invoice_date: string;
  due_date: string;
  terms: string;
  memo: string;
  item: string;
  description: string;
  quantity: string;
  rate: string;
  amount: string;
  service_date: string;
};

const col = (key: keyof QboRow, header: string): ColumnDef<QboRow> => ({ key, header, cell: (r) => r[key], csv: (r) => r[key] });

/** The file's columns, in the order of QuickBooks' sample invoice file; matched to its fields in the import's mapping step. */
export const QBO_COLUMNS: ColumnDef<QboRow>[] = [
  col("invoice_no", "InvoiceNo"),
  col("customer", "Customer"),
  col("invoice_date", "InvoiceDate"),
  col("due_date", "DueDate"),
  col("terms", "Terms"),
  col("memo", "Memo"),
  col("item", "Item(Product/Service)"),
  col("description", "ItemDescription"),
  col("quantity", "ItemQuantity"),
  col("rate", "ItemRate"),
  col("amount", "ItemAmount"),
  col("service_date", "ServiceDate"),
];

/** Why an invoice stays out of the file. */
export type QboLeftOutReason = "void" | "number_too_long" | "customer_name_too_long" | "no_lines" | "too_many_lines";
export const QBO_LEFT_OUT_TEXT: Record<QboLeftOutReason, string> = {
  void: "void invoices are not exported",
  number_too_long: `the invoice number is longer than ${QBO_MAX_INVOICE_NUMBER} characters`,
  customer_name_too_long: `the customer name is longer than ${QBO_MAX_NAME} characters`,
  no_lines: "the invoice has no lines",
  too_many_lines: `the invoice has more lines than one file holds (${QBO_MAX_ROWS_PER_FILE - 1})`,
};

/** Why `inv` cannot go into a QuickBooks file, or null. Never truncated: a refused invoice is listed, not changed. */
export function qboLeftOutReason(inv: QboInvoice, lines: readonly QboLine[]): QboLeftOutReason | null {
  if (inv.status === "void") return "void";
  if (inv.invoice_number.length > QBO_MAX_INVOICE_NUMBER) return "number_too_long";
  if (inv.customer_name.length > QBO_MAX_NAME) return "customer_name_too_long";
  if (lines.length === 0) return "no_lines";
  if (lines.length + 1 > QBO_MAX_ROWS_PER_FILE) return "too_many_lines";
  return null;
}

/** The rows of one invoice: one per line in the lines' order, each repeating the invoice's columns. */
export function qboRows(inv: QboInvoice, lines: readonly QboLine[], names: QboItemNames): QboRow[] {
  const head = {
    invoice_no: inv.invoice_number,
    customer: inv.customer_name,
    invoice_date: qboDate(inv.issued_on),
    due_date: qboDate(inv.due_on),
    terms: qboTerms(inv.payment_terms_days),
    memo: qboMemo(inv),
  };
  return [...lines]
    .sort((a, b) => a.sequence - b.sequence)
    .map((l) => {
      const amount = centsToDecimal(l.amount_cents);
      return {
        ...head,
        item: names[l.kind] ?? QBO_DEFAULT_ITEM_NAMES[l.kind] ?? l.kind,
        description: l.description?.trim() || kindLabel(l.kind),
        quantity: "1",
        rate: amount,
        amount,
        service_date: inv.delivery_on ? qboDate(inv.delivery_on) : "",
      };
    });
}

export type QboFile = { invoices: { id: string; invoice_number: string }[]; rows: QboRow[] };
export type QboExport = { files: QboFile[]; leftOut: { id: string; invoice_number: string; reason: QboLeftOutReason }[] };

/**
 * The selection (in the list's order) as QuickBooks files: invoices that
 * cannot go are left out with their reason; the rest fill files in order, a
 * new file starting when the next invoice would pass 100 invoices or 1,000
 * rows (the header included). An invoice is never split across files.
 */
export function buildQboExport(invoices: readonly QboInvoice[], linesOf: (invoiceId: string) => readonly QboLine[], names: QboItemNames): QboExport {
  const files: QboFile[] = [];
  const leftOut: QboExport["leftOut"] = [];
  let current: QboFile | null = null;
  for (const inv of invoices) {
    const lines = linesOf(inv.id);
    const reason = qboLeftOutReason(inv, lines);
    if (reason) {
      leftOut.push({ id: inv.id, invoice_number: inv.invoice_number, reason });
      continue;
    }
    const rows = qboRows(inv, lines, names);
    if (!current || current.invoices.length >= QBO_MAX_INVOICES_PER_FILE || current.rows.length + rows.length + 1 > QBO_MAX_ROWS_PER_FILE) {
      current = { invoices: [], rows: [] };
      files.push(current);
    }
    current.invoices.push({ id: inv.id, invoice_number: inv.invoice_number });
    current.rows.push(...rows);
  }
  return { files, leftOut };
}

/** The file's text: byte-order mark, the header, one CRLF-ended row per line. */
export function qboCsv(rows: readonly QboRow[]): string {
  return toCsv(QBO_COLUMNS, [...rows]);
}

// ── The export mark ─────────────────────────────────────────────────────────

/** Whether instant `a` is after `b` (PostgREST timestamps; equal milliseconds compare by their text, which keeps the microseconds). */
function after(a: string, b: string): boolean {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return ta !== tb ? ta > tb : a.length === b.length && a > b;
}

export type QboExportState = "not_exported" | "exported" | "changed";

/**
 * An invoice's state against its last QuickBooks file. The mark sets
 * updated_at to the same instant, so a later updated_at is a later change:
 * a void after the export, or anything else. A payment recorded after the
 * export is not a change of the invoice QuickBooks holds (record the payment
 * there), so a paid invoice is "changed" only when it changed after both the
 * export and its payment.
 */
export function qboExportState(inv: Pick<InvoiceListRow, "status" | "qbo_exported_at" | "updated_at" | "voided_at" | "paid_at">): QboExportState {
  const at = inv.qbo_exported_at;
  if (!at) return "not_exported";
  if (inv.status === "void") return inv.voided_at && after(inv.voided_at, at) ? "changed" : "exported";
  if (!after(inv.updated_at, at)) return "exported";
  if (inv.status === "paid" && inv.paid_at && after(inv.paid_at, at) && !after(inv.updated_at, inv.paid_at)) return "exported";
  return "changed";
}
