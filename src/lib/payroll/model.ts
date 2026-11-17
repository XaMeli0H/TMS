// Labels, tabs and limits of the payroll module (Phase 10). Pure: client
// components, the seed and the e2e import it.
import type { DriverPaymentMethod, PayItemKind, PayMethod, SettlementLineKind, SettlementStatus } from "@/types/database";

export const SETTLEMENT_STATUSES: readonly { value: SettlementStatus; label: string }[] = [
  { value: "draft", label: "Draft" },
  { value: "approved", label: "Approved" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
];

export const PAY_METHODS: readonly { value: PayMethod; label: string }[] = [
  { value: "per_mile", label: "Per mile" },
  { value: "percent", label: "Percent of linehaul" },
];

/** One-off amounts; `deduction` kinds are taken off the pay (shown with a minus). */
export const PAY_ITEM_KINDS: readonly { value: PayItemKind; label: string; deduction: boolean }[] = [
  { value: "advance", label: "Advance", deduction: true },
  { value: "fine", label: "Fine", deduction: true },
  { value: "deduction", label: "Other deduction", deduction: true },
  { value: "reimbursement", label: "Reimbursement", deduction: false },
  { value: "bonus", label: "Bonus", deduction: false },
  { value: "escrow_refund", label: "Escrow refund", deduction: false },
];

const LINE_LABELS: Record<SettlementLineKind, string> = {
  load_pay: "Load pay",
  empty_miles: "Empty miles",
  detention: "Detention",
  escrow: "Escrow",
  advance: "Advance",
  fine: "Fine",
  deduction: "Other deduction",
  reimbursement: "Reimbursement",
  bonus: "Bonus",
  escrow_refund: "Escrow refund",
};

export const DRIVER_PAYMENT_METHODS: readonly { value: DriverPaymentMethod; label: string }[] = [
  { value: "ach", label: "ACH" },
  { value: "check", label: "Check" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
];

const label = <T extends string>(list: readonly { value: T; label: string }[], v: T): string => list.find((x) => x.value === v)?.label ?? v;
export const settlementStatusLabel = (s: SettlementStatus): string => label(SETTLEMENT_STATUSES, s);
export const payMethodLabel = (m: PayMethod): string => label(PAY_METHODS, m);
export const payItemKindLabel = (k: PayItemKind): string => label(PAY_ITEM_KINDS, k);
export const lineKindLabel = (k: SettlementLineKind): string => LINE_LABELS[k] ?? k;
export const driverPaymentMethodLabel = (m: DriverPaymentMethod): string => label(DRIVER_PAYMENT_METHODS, m);

export const isPayMethod = (v: unknown): v is PayMethod => typeof v === "string" && PAY_METHODS.some((m) => m.value === v);
export const isPayItemKind = (v: unknown): v is PayItemKind => typeof v === "string" && PAY_ITEM_KINDS.some((k) => k.value === v);
export const isDriverPaymentMethod = (v: unknown): v is DriverPaymentMethod => typeof v === "string" && DRIVER_PAYMENT_METHODS.some((m) => m.value === v);

/** Advance, fine and other deduction come off the pay. */
export const isDeductionKind = (k: PayItemKind): boolean => PAY_ITEM_KINDS.find((x) => x.value === k)?.deduction === true;

/** The line kinds of a load (the gross); escrow and one-off lines are the adjustments. */
export const LOAD_LINE_KINDS: readonly SettlementLineKind[] = ["load_pay", "empty_miles", "detention"];
export const isLoadLineKind = (k: SettlementLineKind): boolean => LOAD_LINE_KINDS.includes(k);

/** The Payroll screen's tabs, within the chosen week. */
export const PAYROLL_TABS = [
  { key: "draft", label: "Draft" },
  { key: "approved", label: "Approved" },
  { key: "paid", label: "Paid" },
  { key: "all", label: "All" },
] as const;
export type PayrollTab = (typeof PAYROLL_TABS)[number]["key"];
export const DEFAULT_PAYROLL_TAB: PayrollTab = "all";
export const isPayrollTab = (v: unknown): v is PayrollTab => typeof v === "string" && PAYROLL_TABS.some((t) => t.key === v);

/** The states each tab lists (All: void ones too). */
export const TAB_STATUSES: Record<PayrollTab, readonly SettlementStatus[]> = {
  draft: ["draft"],
  approved: ["approved"],
  paid: ["paid"],
  all: ["draft", "approved", "paid", "void"],
};

/** driver_pay_terms: a rate per mile in mills (thousandths of a dollar, migration 0028), at most $10.000. */
export const MAX_RATE_MILLS = 10_000;
/** A weekly escrow contribution at most $1,000,000.00; a target at most $10,000,000.00. */
export const MAX_ESCROW_WEEKLY_CENTS = 100_000_000;
export const MAX_ESCROW_TARGET_CENTS = 1_000_000_000;
/** A one-off amount: $0.01 to $1,000,000.00. */
export const MAX_ITEM_CENTS = 100_000_000;
export const MAX_ITEM_NOTE = 200;
export const MAX_VOID_NOTE = 500;
export const MAX_PAYMENT_REFERENCE = 100;
/** Settlements the driver card lists. */
export const DRIVER_RECENT_SETTLEMENTS = 5;
/** Week cards per strip on the Payroll screen. */
export const WEEK_CARDS = 6;
