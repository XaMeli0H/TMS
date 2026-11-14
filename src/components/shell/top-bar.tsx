import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Kbd } from "@/components/ui/kbd";

const TONE = { bad: "text-bad", warn: "text-warn" } as const;

/**
 * The mockup's `.top`, rendered by each page: title, optional KPIs, search, main action.
 * Search is a placeholder until a later phase gives it behaviour: a disabled
 * button, not an input that accepts typing.
 */
export function TopBar({ title, kpis, action }: { title: string; kpis?: { label: string; value: string; tone?: "bad" | "warn" }[]; action?: ReactNode }) {
  return (
    <header className="flex h-[52px] flex-none items-center gap-6 border-b border-line px-[18px]">
      <h1 className="m-0 whitespace-nowrap text-[17px] font-[650] tracking-[-.015em]">{title}</h1>
      {kpis?.map((k) => (
        <div key={k.label} className="flex flex-col whitespace-nowrap leading-[1.15]">
          <small className="text-label uppercase tracking-[.06em] text-muted">{k.label}</small>
          <b className={cx("num text-[14px] font-[650]", k.tone && TONE[k.tone])}>{k.value}</b>
        </div>
      ))}
      <button
        type="button"
        disabled
        title="Search is not available yet"
        className="ml-auto flex w-[270px] items-center gap-2 rounded-control border border-line bg-raised px-2.5 py-1.5 text-left text-muted"
      >
        <Icon name="search" />
        Search or jump to
        <span className="ml-auto">
          <Kbd>⌘K</Kbd>
        </span>
      </button>
      {action}
    </header>
  );
}
