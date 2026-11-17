"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Icon } from "@/components/ui/icon";
import { errorCode } from "@/lib/actions/action-error";
import { setTimezone } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import type { TimezoneMenuModel } from "@/lib/shell/timezone";
import { Menu, MENU_ITEM } from "./menu";

/**
 * The header's zone control (every page's TopBar): the short name of the zone
 * event times are shown in ("CT"), opening the allowed zones and "Same as
 * company". Two clicks: open, choose. The choice is saved to the profile
 * (setTimezone, a personal setting) and the action re-renders the page, so
 * every event time follows. Stop times and business days do not change.
 * `model` is built on the server (timezoneMenuModel).
 */
export function TimezoneMenu({ model }: { model: TimezoneMenuModel }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const choose = (value: string | null) => {
    if (value === model.current) return;
    setError(null);
    start(async () => {
      try {
        await setTimezone(value);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  return (
    <div className="flex items-center gap-2">
      {error ? (
        <span role="alert" className="text-secondary text-bad max-md:max-w-32 max-md:truncate">
          {error}
        </span>
      ) : null}
      <Menu
        label="Time zone"
        placement="down"
        align="end"
        triggerClassName="flex items-center gap-1 rounded-small px-1.5 py-1 text-text2 hover:bg-hover hover:text-text max-md:min-h-11 max-md:px-2"
        trigger={
          <span className="flex items-center gap-1" title={model.title} aria-busy={pending || undefined}>
            <span className="num text-secondary font-semibold">{model.short}</span>
            <Icon name="chevron-down" />
          </span>
        }
      >
        {model.options.map((o) => {
          const on = o.value === model.current;
          return (
            <button key={o.value ?? "company"} type="button" className={MENU_ITEM} aria-current={on ? "true" : undefined} disabled={pending} onClick={() => choose(o.value)}>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {on ? <Icon name="check" /> : null}
            </button>
          );
        })}
      </Menu>
    </div>
  );
}
