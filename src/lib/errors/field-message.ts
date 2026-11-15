// The sentence under a form field, told by the field's own rule where it knows more than the code
// (fix wave E-6). Pure: used by the client forms.
import type { FieldSpec } from "@/lib/masterdata/form";
import { errorMessage } from "./messages";

/** A bound as the product writes numbers: thousands separators, decimals only when it has them; a year without a separator. */
function bound(n: number, rule: Extract<FieldSpec, { kind: "int" | "decimal" }>): string {
  const years = rule.kind === "int" && rule.min >= 1000 && rule.max <= 9999;
  return n.toLocaleString("en-US", { useGrouping: !years, maximumFractionDigits: rule.kind === "decimal" ? rule.scale : 0 });
}

/** A number as the forms read one (commas only between groups of three), with a fraction. */
const FRACTION_RE = /^-?([1-9]\d{0,2}(,\d{3})+|\d+)?\.\d+$/;

/**
 * The sentence for field error `code` on a field with `rule` (`text`: what was typed, when known): a
 * number field says "Enter a number." for something that is not one ("Enter a whole number." for a
 * number with a fraction in a whole-number field), and names its bounds for a value outside them;
 * every other case is the code's own sentence (errorMessage). The codes themselves stay as they are.
 */
export function fieldErrorMessage(code: string, rule?: FieldSpec, text?: string): string {
  if (rule && (rule.kind === "int" || rule.kind === "decimal")) {
    if (code === "invalid") return rule.kind === "int" && text !== undefined && FRACTION_RE.test(text.trim()) ? "Enter a whole number." : "Enter a number.";
    if (code === "out_of_range") return `Enter a value from ${bound(rule.min, rule)} to ${bound(rule.max, rule)}.`;
  }
  return errorMessage(code);
}
