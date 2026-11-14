"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { moduleLabel, SWITCHABLE_MODULES } from "@/lib/platform/rooms";
import type { ModuleKey } from "@/lib/rights/modules";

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
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {SWITCHABLE_MODULES.map((key) => (
          <Checkbox key={key} name="enabled_modules" value={key} label={moduleLabel(key)} checked={value.includes(key)} onChange={(e) => toggle(key, e.target.checked)} disabled={disabled} />
        ))}
      </div>
      <div className="flex items-start gap-2">
        <p className="m-0 flex-1 text-secondary text-muted">Settings (team, rights and company) is always on. A module that is not built yet has no screen until it is.</p>
        <Button size="sm" variant="ghost" onClick={() => onChange(all ? [] : [...SWITCHABLE_MODULES])} disabled={disabled}>
          {all ? "Clear all" : "Select all"}
        </Button>
      </div>
    </fieldset>
  );
}
