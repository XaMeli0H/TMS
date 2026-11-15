import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { StatusDot } from "@/components/ui/status-dot";
import type { BarTone, PlannerBar, PlannerBoard, PlannerRow, UnassignedLoad } from "@/lib/planner/board";
import { dayHeading, WEEK_DAYS, type PlannerWeek } from "@/lib/planner/week";

/** Height of one lane of bars and the padding above and below a row's lanes, in px. */
const LANE_PX = 34;
const ROW_PAD_PX = 8;
const NAME_COL = "grid-cols-[208px_minmax(0,1fr)]";

/** The loads list's status tones, as a bar: a tinted fill with the tone's edge. */
const BAR_TONE: Record<BarTone, string> = {
  idle: "border-d-idle bg-[color-mix(in_srgb,var(--d-idle)_16%,var(--raised))]",
  blue: "border-d-blue bg-[color-mix(in_srgb,var(--d-blue)_14%,var(--raised))]",
  warn: "border-d-warn bg-[color-mix(in_srgb,var(--d-warn)_14%,var(--raised))]",
  ok: "border-d-ok bg-[color-mix(in_srgb,var(--d-ok)_14%,var(--raised))]",
  teal: "border-d-teal bg-[color-mix(in_srgb,var(--d-teal)_14%,var(--raised))]",
};
/** Delivered loads: quieter than the work ahead. */
const MUTED = "border-line bg-hover text-muted";

const pct = (days: number) => (days / WEEK_DAYS) * 100;

const NAV_LINK = "rounded-small border border-line bg-raised px-2.5 py-1 text-secondary no-underline hover:bg-hover";

/**
 * The Planner screen's body (the mockup's direction B): the week's controls,
 * the board (a row per driver, the days as columns, loads as bars that link
 * to the shared load card) and the loads without a driver on the right; the
 * card (320px) beside them when `?id=` is open. The board scrolls sideways
 * inside its panel on narrow screens.
 */
export function PlannerScreen(p: {
  board: PlannerBoard;
  week: PlannerWeek;
  /** Links of the week's controls. */
  weekHrefs: { prev: string; current: string; next: string };
  /** The card link of each load on the board, by id. */
  hrefFor: Record<string, string>;
  selectedId: string | null;
  card: ReactNode;
}): ReactNode {
  const { board, week } = p;
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-[18px] py-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="planner-week" className="m-0 text-[15px] font-[650]">
            {week.label}
          </h2>
          <nav aria-label="Week" className="flex items-center gap-1.5">
            <Link href={p.weekHrefs.prev} scroll={false} className={cx(NAV_LINK, "text-text2")}>
              Previous week
            </Link>
            <Link href={p.weekHrefs.current} scroll={false} aria-current={week.isCurrent ? "true" : undefined} className={cx(NAV_LINK, week.isCurrent ? "font-semibold text-text" : "text-text2")}>
              This week
            </Link>
            <Link href={p.weekHrefs.next} scroll={false} className={cx(NAV_LINK, "text-text2")}>
              Next week
            </Link>
          </nav>
          <p className="m-0 ml-auto text-secondary text-muted">Assign drivers on the load card</p>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_280px] gap-3">
          <Board board={board} week={week} hrefFor={p.hrefFor} selectedId={p.selectedId} />
          <Unassigned loads={board.unassigned} hrefFor={p.hrefFor} selectedId={p.selectedId} />
        </div>
      </div>
      {p.card}
    </div>
  );
}

function Board({ board, week, hrefFor, selectedId }: { board: PlannerBoard; week: PlannerWeek; hrefFor: Record<string, string>; selectedId: string | null }): ReactNode {
  return (
    <section aria-labelledby="planner-week" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-line bg-raised">
      <div data-testid="planner-scroll" className="min-h-0 flex-1 overflow-auto">
        <div className="min-w-[960px]">
          <div className={cx("sticky top-0 z-10 grid border-b border-line bg-raised", NAME_COL)}>
            <div className="px-3 py-2 text-label uppercase tracking-[.06em] text-muted">Driver</div>
            <ol aria-label="Days" className="m-0 grid list-none grid-cols-7 p-0">
              {week.days.map((day, i) => {
                const h = dayHeading(day);
                const today = i === week.todayIndex;
                return (
                  <li key={day} aria-current={today ? "date" : undefined} className={cx("border-l border-line2 px-2.5 py-2 text-secondary", today ? "bg-sel font-[650] text-ok" : "text-muted")}>
                    {`${h.weekday} ${h.date}`}
                    {today ? " · Today" : ""}
                  </li>
                );
              })}
            </ol>
          </div>
          {board.rows.length === 0 ? (
            <p className="m-0 px-3.5 py-6 text-text2">No drivers yet. Add drivers to plan their week.</p>
          ) : (
            <ul aria-label="Drivers" className="m-0 list-none p-0">
              {board.rows.map((r) => (
                <DriverRow key={r.driverId} row={r} todayIndex={week.todayIndex} hrefFor={hrefFor} selectedId={selectedId} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function DriverRow({ row, todayIndex, hrefFor, selectedId }: { row: PlannerRow; todayIndex: number | null; hrefFor: Record<string, string>; selectedId: string | null }): ReactNode {
  return (
    <li data-planner-row={row.driverNumber} className={cx("grid border-b border-line2", NAME_COL)}>
      <div className="flex min-w-0 flex-col justify-center gap-0.5 border-r border-line2 px-3 py-2">
        <span className="truncate font-semibold">{row.name}</span>
        <span className="truncate text-secondary text-muted">
          {row.truckUnit ? `Truck ${row.truckUnit}` : "No truck"}
          {row.free ? " · Free this week" : ""}
        </span>
        {row.undated.length > 0 ? (
          <span className="text-secondary">
            <span className="text-muted">No dates: </span>
            {row.undated.map((c, k) => (
              <span key={c.loadId}>
                {k > 0 ? ", " : ""}
                <Link href={hrefFor[c.loadId] ?? "#"} scroll={false} aria-label={c.label} aria-current={c.loadId === selectedId ? "true" : undefined} className="num text-text underline">
                  {c.loadNumber}
                </Link>
              </span>
            ))}
          </span>
        ) : null}
      </div>
      <div className="relative" style={{ height: row.lanes * LANE_PX + 2 * ROW_PAD_PX }}>
        <div aria-hidden="true" className="absolute inset-0 grid grid-cols-7">
          {Array.from({ length: WEEK_DAYS }, (_, i) => (
            <div key={i} className={cx("border-l border-line2", i === todayIndex && "bg-sel")} />
          ))}
        </div>
        {row.bars.map((b) => (
          <Bar key={b.loadId} bar={b} href={hrefFor[b.loadId] ?? "#"} selected={b.loadId === selectedId} />
        ))}
      </div>
    </li>
  );
}

function Bar({ bar, href, selected }: { bar: PlannerBar; href: string; selected: boolean }): ReactNode {
  return (
    <Link
      data-planner-bar
      data-lane={bar.lane}
      data-continues={bar.before && bar.after ? "both" : bar.before ? "before" : bar.after ? "after" : undefined}
      href={href}
      scroll={false}
      aria-label={bar.label}
      title={bar.label}
      aria-current={selected ? "true" : undefined}
      className={cx(
        "absolute flex h-[28px] items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-small border-l-[3px] px-2 text-secondary no-underline",
        bar.muted ? MUTED : cx(BAR_TONE[bar.tone], "text-text"),
        bar.before && "rounded-l-none",
        bar.after && "rounded-r-none",
        selected && "ring-2 ring-selbar",
      )}
      style={{ left: `calc(${pct(bar.from)}% + 2px)`, width: `calc(${pct(bar.to - bar.from)}% - 4px)`, top: ROW_PAD_PX + bar.lane * LANE_PX }}
    >
      {bar.before ? <span aria-hidden="true">‹</span> : null}
      <span className="num font-semibold">{bar.loadNumber}</span>
      <span className="truncate">{bar.route}</span>
      {bar.after ? (
        <span aria-hidden="true" className="ml-auto">
          ›
        </span>
      ) : null}
    </Link>
  );
}

function Unassigned({ loads, hrefFor, selectedId }: { loads: UnassignedLoad[]; hrefFor: Record<string, string>; selectedId: string | null }): ReactNode {
  return (
    <section aria-labelledby="planner-unassigned" className="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line bg-raised">
      <h2 id="planner-unassigned" className="m-0 flex items-center gap-1.5 px-3.5 pt-3 pb-2 text-[13.5px] font-[650]">
        Unassigned
        <span className="num font-normal text-muted">{`· ${loads.length}`}</span>
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {loads.length === 0 ? (
          <p className="m-0 px-3.5 py-4 text-text2">Every load this week has a driver.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {loads.map((l) => {
              const on = l.loadId === selectedId;
              return (
                <li key={l.loadId}>
                  <Link
                    data-planner-unassigned
                    href={hrefFor[l.loadId] ?? "#"}
                    scroll={false}
                    aria-label={l.label}
                    aria-current={on ? "true" : undefined}
                    className={cx("flex flex-col gap-0.5 border-l-2 px-3.5 py-2 text-text no-underline hover:bg-hover", on ? "border-selbar bg-sel" : "border-transparent")}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="num font-semibold">{l.loadNumber}</span>
                      <span className="ml-auto flex items-center gap-1.5 text-secondary text-muted">
                        <StatusDot tone={l.tone} />
                        {l.statusLabel}
                      </span>
                    </span>
                    <span className="truncate">{l.route}</span>
                    <span className="truncate text-secondary text-muted">{[l.pickup ? `Pickup ${l.pickup}` : "No dates", l.customer].join(" · ")}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
