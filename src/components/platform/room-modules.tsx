"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { moduleLabel, SWITCHABLE_MODULES } from "@/lib/platform/rooms";
import { MODULES, unbuiltModuleLabels, type ModuleKey } from "@/lib/rights/modules";

/** "Accounting · billing status on loads": a right without a page of its own says what it covers. */
function boxLabel(key: ModuleKey): string {
  const summary = MODULES.find((m) => m.key === key)?.summary;
  return summary ? `${moduleLabel(key)} · ${summary.charAt(0).toLowerCase()}${summary.slice(1)}` : moduleLabel(key);
}

/** "Payroll, Safety and Maintenance". */
function listText(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The modules of a room, one checkbox each, posted as `enabled_modules`
 * entries. Controlled: the parent keeps the list, so a failed save keeps the
 * ticks. Settings (team, rights, company) is always on and has no box.
 */
export function RoomModules({ value, onChange, disabled }: { value: ModuleKey[]; onChange: (next: ModuleKey[]) => void; disabled?: boolean }) {
  const toggle = (key: ModuleKey, on: boolean) => onChange(SWITCHABLE_MODULES.filter((k) => (k === key ? on : value.includes(k))));
  const all = value.length === SWITCHABLE_MODULES.length;
  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1 p-0 font-medium text-text2">Modules</legend>
      {/* Phone: one module per row, a 44px row each, divided like a settings list. */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 max-md:grid-cols-1 max-md:gap-0 max-md:rounded-control max-md:border max-md:border-line max-md:px-3">
        {SWITCHABLE_MODULES.map((key) => (
          <div key={key} className="contents max-md:flex max-md:min-h-11 max-md:items-center max-md:border-b max-md:border-line2 max-md:last:border-b-0">
            <Checkbox name="enabled_modules" value={key} label={boxLabel(key)} className="max-md:w-full" checked={value.includes(key)} onChange={(e) => toggle(key, e.target.checked)} disabled={disabled} />
          </div>
        ))}
      </div>
      <div className="flex items-start gap-2">
        <p className="m-0 flex-1 text-secondary text-muted">
          Settings (team, rights and company) is always on. Switching Accounting off stops billing on loads for everyone.
          {unbuiltModuleLabels().length ? ` ${listText(unbuiltModuleLabels())} ${unbuiltModuleLabels().length === 1 ? "is" : "are"} not built yet.` : null}
        </p>
        <Button size="sm" variant="ghost" onClick={() => onChange(all ? [] : [...SWITCHABLE_MODULES])} disabled={disabled}>
          {all ? "Clear all" : "Select all"}
        </Button>
      </div>
    </fieldset>
  );
}
