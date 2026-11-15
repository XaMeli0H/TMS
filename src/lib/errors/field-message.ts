// The sentence under a form field, told by the field's own rule where it knows more than the code
// (fix wave E-6). Pure: used by the client forms.
import type { FieldSpec } from "@/lib/masterdata/form";
import { errorMessage } from "./messages";

/** A bound as the product writes numbers: thousands separators, decimals only when it has them; a year without a separator. */
function bound(n: number, rule: Extract<FieldSpec, { kind: "int" | "decimal" }>): string {
  const years = rule.kind === "int" && rule.min >= 1000 && rule.max <= 9999;
  return n.toLocaleString("en-US", { useGrouping: !years, maximumFractionDigits: rule.kind === "decimal" ? rule.scale : 0 });
}

/**
 * The sentence for field error `code` on a field with `rule`: a number field says "Enter a number."
 * for something that is not one, and names its bounds for a value outside them; every other case
 * is the code's own sentence (errorMessage). The codes themselves stay as they are.
 */
export function fieldErrorMessage(code: string, rule?: FieldSpec): string {
  if (rule && (rule.kind === "int" || rule.kind === "decimal")) {
    if (code === "invalid") return "Enter a number.";
    if (code === "out_of_range") return `Enter a value from ${bound(rule.min, rule)} to ${bound(rule.max, rule)}.`;
  }
  return errorMessage(code);
}
