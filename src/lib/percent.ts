// Percents people type (a commission, a factor's usual fee): 0 to 100 with at
// most two decimals, as numeric(5,2) stores them. Pure.

/** "12.35" or "12.35%" → 12.35; null for anything outside 0..100 or with more than two decimals. */
export function parsePercent2(text: string): number | null {
  const t = text.trim().replace(/\s*%$/, "");
  if (!/^(?:\d{1,3}(?:\.\d{0,2})?|\.\d{1,2})$/.test(t)) return null;
  const n = Number(t);
  return n <= 100 ? n : null;
}

/** 12.35 → "12.35%", 3 → "3%". */
export const formatPercent2 = (n: number): string => `${Number(n)}%`;
