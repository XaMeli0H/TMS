import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useDisplayZone } from "@/components/shell/room-scope";
import { todayIn } from "@/lib/format/datetime";
import { cx } from "./cx";
import { FADE_IN } from "./motion";
import { Dialog } from "./dialog";
import { Icon } from "./icon";
import { useIsPhone } from "./phone-sheet";

/**
 * The calendar behind DateField (docs/superpowers/specs/2026-11-30-date-field-design.md). Our own, so it reads
 * the same in every browser language. The week starts on Sunday (US). On a phone it is a bottom sheet; on a
 * desktop a popover under the field (above it when there is no room). The popover uses the Popover API's top
 * layer, so it works inside a modal <dialog> (whose outside is inert) and ignores any transformed parent.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${pad(m + 1)}-${pad(d)}`;


/** Where the calendar opens: the value, else today, kept within min and max. */
export function openingMonth(value: string, today: string, min?: string, max?: string): { y: number; m: number } {
  let iso = value || today;
  if (min && iso < min) iso = min;
  if (max && iso > max) iso = max;
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) - 1 };
}

/** 42 cells (six weeks) starting on the Sunday on or before the 1st; null for days of the neighbouring months. */
export function monthCells(y: number, m: number): (number | null)[] {
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, i) => (i >= first && i < first + days ? i - first + 1 : null));
}

type Props = {
  value: string;
  min?: string;
  max?: string;
  optional: boolean;
  anchor: HTMLElement | null;
  onPick: (iso: string) => void;
  onClear: () => void;
  onClose: () => void;
};

export function DatePicker(p: Props) {
  const phone = useIsPhone();
  const body = <Calendar {...p} />;
  if (phone) {
    return (
      <Dialog open title="Choose a date" onClose={p.onClose} sheet="auto">
        {body}
      </Dialog>
    );
  }
  return (
    <Popover anchor={p.anchor} onClose={p.onClose}>
      {body}
    </Popover>
  );
}

const supportsPopover = () => typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";

function Popover({ anchor, onClose, children }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof el.showPopover === "function" && !el.matches(":popover-open")) el.showPopover();
    const place = () => {
      if (!anchor) return;
      const a = anchor.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const gap = 4;
      const below = a.bottom + gap + h <= window.innerHeight || a.top - gap - h < 0;
      const top = below ? a.bottom + gap : a.top - gap - h;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8));
      setPos({ top: Math.max(8, top), left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (typeof el.hidePopover === "function" && el.matches(":popover-open")) el.hidePopover();
    };
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The calendar closes first; a surrounding dialog stays open.
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={ref}
      // Without the Popover API (old browsers, tests) the element stays a plain fixed box.
      popover={supportsPopover() ? "manual" : undefined}
      role="dialog"
      aria-label="Choose a date"
      style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden" }}
      className={cx("fixed z-50 m-0 w-72 rounded-control border border-line bg-raised p-2 text-text shadow-pop", FADE_IN)}
    >
      {children}
    </div>
  );
}

function Calendar({ value, min, max, optional, onPick, onClear }: Props) {
  // Today in the session's display zone (only outlined; nothing saved depends on it). Outside the app shell
  // there is no zone: no outline, and an empty field opens on the UTC month.
  const zone = useDisplayZone();
  const today = todayIn(zone ?? "UTC");
  const isToday = (iso: string) => zone !== null && iso === today;
  const [view, setView] = useState(() => openingMonth(value, today, min, max));
  const [years, setYears] = useState(false);
  const outOfRange = (iso: string) => (min !== undefined && min !== "" && iso < min) || (max !== undefined && max !== "" && iso > max);
  const step = (delta: number) =>
    setView((v) => {
      const n = v.y * 12 + v.m + delta;
      return { y: Math.floor(n / 12), m: ((n % 12) + 12) % 12 };
    });
  const navButton = "inline-flex size-8 items-center justify-center rounded-control text-muted hover:bg-hover max-md:size-11";

  if (years) {
    const start = view.y - (view.y % 12);
    return (
      <div>
        <div className="mb-1 flex items-center justify-between">
          <button type="button" className={navButton} aria-label="Earlier years" onClick={() => setView((v) => ({ ...v, y: v.y - 12 }))}>
            <Icon name="chevron-left" />
          </button>
          <span className="font-medium">
            {start}–{start + 11}
          </span>
          <button type="button" className={navButton} aria-label="Later years" onClick={() => setView((v) => ({ ...v, y: v.y + 12 }))}>
            <Icon name="chevron-right" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {Array.from({ length: 12 }, (_, i) => start + i).map((y) => (
            <button
              key={y}
              type="button"
              aria-pressed={y === view.y}
              className={cx("rounded-control py-2 hover:bg-hover max-md:py-3", y === view.y && "bg-sel")}
              onClick={() => {
                setView((v) => ({ ...v, y }));
                setYears(false);
              }}
            >
              {y}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <button type="button" className={navButton} aria-label="Previous month" onClick={() => step(-1)}>
          <Icon name="chevron-left" />
        </button>
        <button type="button" className="rounded-control px-2 py-1 font-medium hover:bg-hover" aria-label="Choose a year" onClick={() => setYears(true)}>
          {MONTHS[view.m]} {view.y}
        </button>
        <button type="button" className={navButton} aria-label="Next month" onClick={() => step(1)}>
          <Icon name="chevron-right" />
        </button>
      </div>
      <div role="grid" aria-label={`${MONTHS[view.m]} ${view.y}`} className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((w) => (
          <span key={w} role="columnheader" className="py-1 text-xs text-muted">
            {w}
          </span>
        ))}
        {monthCells(view.y, view.m).map((d, i) => {
          if (d === null) return <span key={i} />;
          const iso = isoOf(view.y, view.m, d);
          const selected = iso === value;
          return (
            <button
              key={i}
              type="button"
              role="gridcell"
              aria-label={`${MONTHS[view.m]} ${d}, ${view.y}`}
              aria-selected={selected}
              aria-current={isToday(iso) ? "date" : undefined}
              disabled={outOfRange(iso)}
              onClick={() => onPick(iso)}
              className={cx(
                "rounded-control py-1.5 tabular-nums hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent max-md:py-2.5",
                selected && "bg-sel font-medium",
                isToday(iso) && "outline outline-1 -outline-offset-1 outline-line",
              )}
            >
              {d}
            </button>
          );
        })}
      </div>
      {optional && (
        <div className="mt-1 flex justify-end">
          <button type="button" className="rounded-control px-2 py-1 text-muted hover:bg-hover" onClick={onClear}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
