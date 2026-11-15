import { StatusDot } from "@/components/ui/status-dot";
import type { StatusOption } from "@/lib/masterdata/list";

/** Status dot and its label (the mockup's `.st`); an unknown value is shown as is. */
export function StatusLabel({ value, options }: { value: string; options: readonly StatusOption[] }) {
  const o = options.find((x) => x.value === value);
  return (
    <span className="inline-flex items-center gap-[7px]">
      <StatusDot tone={o?.tone ?? "idle"} />
      {o?.label ?? value}
    </span>
  );
}

/** The label of a status value, for CSV and text. */
export function statusText(value: string, options: readonly StatusOption[]): string {
  return options.find((x) => x.value === value)?.label ?? value;
}
