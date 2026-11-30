// Labels and limits of truck expenses (Phase 11, migration 0016). Pure:
// client components and the seed import it.
import type { UnitExpenseKind } from "@/types/database";

export const EXPENSE_KINDS: readonly { value: UnitExpenseKind; label: string }[] = [
  { value: "fuel", label: "Fuel" },
  { value: "def", label: "DEF" },
  { value: "toll", label: "Toll" },
  { value: "scale", label: "Scale" },
  { value: "parking", label: "Parking" },
  { value: "other", label: "Other" },
];

export const expenseKindLabel = (k: UnitExpenseKind): string => EXPENSE_KINDS.find((x) => x.value === k)?.label ?? k;
export const isExpenseKind = (v: unknown): v is UnitExpenseKind => typeof v === "string" && EXPENSE_KINDS.some((k) => k.value === v);

/** Kinds that take gallons: fuel must have them, DEF may. */
export const GALLON_KINDS: readonly UnitExpenseKind[] = ["fuel", "def"];
export const gallonsRequired = (k: UnitExpenseKind) => k === "fuel";
export const gallonsAllowed = (k: UnitExpenseKind) => GALLON_KINDS.includes(k);

/** unit_expenses columns. */
export const MAX_EXPENSE_CENTS = 100_000_000;
export const MAX_GALLONS = 100_000;
export const MAX_ODOMETER_MI = 9_999_999;
export const MAX_EXPENSE_VENDOR = 120;
export const MAX_EXPENSE_NOTES = 500;
/** A load number as the loads list writes it. */
export const MAX_LOAD_NUMBER = 20;

/** Rows per page of the Expenses tab. */
export const EXPENSES_PAGE_SIZE = 50;
/** The truck card's block: the last days of expenses. */
export const TRUCK_EXPENSE_DAYS = 90;

export const EXPENSES_PATH = "/accounting/expenses";

/** Accounting › Expenses › Import fuel card (migration 0043). */
export const FUEL_IMPORT_PATH = "/accounting/expenses/fuel";
