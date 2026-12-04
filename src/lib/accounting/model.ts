// Labels, tabs and limits of the accounting module (Phase 5). Pure: client
// components and the seed import it.
import type { InvoiceStatus, PaymentMethod } from "@/types/database";

export const INVOICE_STATUSES: readonly { value: InvoiceStatus; label: string }[] = [
  { value: "issued", label: "Issued" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
];

export const PAYMENT_METHODS: readonly { value: PaymentMethod; label: string }[] = [
  { value: "ach", label: "ACH" },
  { value: "check", label: "Check" },
  { value: "wire", label: "Wire" },
  { value: "factoring", label: "Factoring" },
  { value: "other", label: "Other" },
];

export const invoiceStatusLabel = (s: InvoiceStatus): string => INVOICE_STATUSES.find((x) => x.value === s)?.label ?? s;
export const paymentMethodLabel = (m: PaymentMethod): string => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;
export const isPaymentMethod = (v: unknown): v is PaymentMethod => typeof v === "string" && PAYMENT_METHODS.some((m) => m.value === v);

/** The Accounting screen's tabs: the loads waiting for an invoice, those of them with every paper, then invoices by state. */
export const ACCOUNTING_TABS = [
  { key: "ready", label: "Ready to bill" },
  { key: "papers", label: "Papers complete" },
  { key: "billed", label: "Billed" },
  { key: "paid", label: "Paid" },
  { key: "void", label: "Void" },
] as const;
export type AccountingTab = (typeof ACCOUNTING_TABS)[number]["key"];
export const DEFAULT_ACCOUNTING_TAB: AccountingTab = "ready";
export const isAccountingTab = (v: unknown): v is AccountingTab => typeof v === "string" && ACCOUNTING_TABS.some((t) => t.key === v);

/** The tabs that list loads; the others list invoices. */
export type LoadsTab = "ready" | "papers";
export type InvoiceTab = Exclude<AccountingTab, LoadsTab>;
export const isLoadsTab = (tab: AccountingTab): tab is LoadsTab => tab === "ready" || tab === "papers";

/** The invoice state each invoice tab lists (Billed: issued and not paid yet). */
export const TAB_STATUS: Record<InvoiceTab, InvoiceStatus> = { billed: "issued", paid: "paid", void: "void" };

/** Payment terms when neither the customer nor the room's settings give any. */
export const DEFAULT_TERMS_DAYS = 30;
export const MAX_TERMS_DAYS = 180;
/** A void's reason (invoices.void_reason). */
export const MAX_VOID_REASON = 500;
/** A payment's reference: check or ACH trace number (invoices.payment_reference). */
export const MAX_PAYMENT_REFERENCE = 100;
/** accounting_settings columns. */
export const MAX_CARRIER_DETAILS = 500;
export const MAX_REMIT_TO = 500;
export const MAX_INVOICE_FOOTER = 2000;
/** Rows per page on the Accounting screen. */
export const ACCOUNTING_PAGE_SIZE = 50;
