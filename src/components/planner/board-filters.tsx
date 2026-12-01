import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Select } from "@/components/ui/select";
import { US_STATES } from "@/lib/format/us";
import type { BoardFilters } from "@/lib/planner/filters";
import { EQUIPMENT_TYPES } from "@/lib/trailers/model";
import { DateField } from "@/components/ui/date-field";

// The Planner board's filters (dispatchers Task 7): a plain GET form, so it
// works without scripts. It keeps the week and the phone's view and day;
// the open card and the assigning state are dropped (Apply shows a new board).

/** The search params the filter form carries over as hidden fields. */
const KEEP = ["week", "view", "day"] as const;

export interface PlannerFilterBar {
  value: BoardFilters;
  /** The Dispatcher select's options: "me" (when signed in as a member), "all", "none", then the members. */
  dispatchers: { value: string; label: string }[];
  pathname: string;
  searchParams: Record<string, string | string[] | undefined>;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const LABEL = "flex flex-col gap-1 text-secondary text-muted";

export function BoardFilterForm({ bar }: { bar: PlannerFilterBar }): ReactNode {
  const { value } = bar;
  // A dispatcher in the URL that is not offered (a former member) still shows as chosen.
  const options = bar.dispatchers.some((o) => o.value === value.dispatcher) ? bar.dispatchers : [...bar.dispatchers, { value: value.dispatcher, label: "Former dispatcher" }];
  return (
    <form role="search" aria-label="Board filters" method="get" action={bar.pathname} className="flex flex-wrap items-end gap-2">
      {KEEP.map((k) => {
        const v = first(bar.searchParams[k]);
        return v ? <input key={k} type="hidden" name={k} value={v} /> : null;
      })}
      <label className={LABEL}>
        Dispatcher
        <Select name="dispatcher" defaultValue={value.dispatcher} className="min-w-40">
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
      <label className={LABEL}>
        Trailer type
        <Select name="equipment" defaultValue={value.equipment ?? ""}>
          <option value="">Any</option>
          {EQUIPMENT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
      </label>
      <label className={LABEL}>
        State
        <Select name="state" defaultValue={value.state ?? ""}>
          <option value="">Any</option>
          {US_STATES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.code}
            </option>
          ))}
        </Select>
      </label>
      <label className={LABEL}>
        Available by
        <DateField name="available_by" defaultValue={value.availableBy ?? ""} />
      </label>
      <button type="submit" className={cx(buttonClass("secondary"), "max-md:min-h-11")}>
        Apply
      </button>
    </form>
  );
}
