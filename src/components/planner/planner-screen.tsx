import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import { ASSIGNING_MISSING_TEXT, type AssigningState } from "@/lib/planner/assigning";
import { BOARD_MIN_PX, MIN_BAR_PX, NAME_COL_PX } from "@/lib/planner/bar-face";
import { dayAgenda, freeOnDay, PLANNER_VIEWS, type DayRow, type PlannerView } from "@/lib/planner/day";
import type { PlannerBar, PlannerBoard, PlannerRow, UnassignedLoad } from "@/lib/planner/board";
import { plannerLegend } from "@/lib/planner/legend";
import { dayHeading, WEEK_DAYS, type PlannerWeek } from "@/lib/planner/week";
import type { DispatcherSummaryRow } from "@/lib/dispatchers/types";
import { AssigningEscape } from "./assigning-escape";
import { BoardFilterForm, type PlannerFilterBar } from "./board-filters";
import { DispatcherSummary } from "./dispatcher-summary";
import { AddHomeTime, HOME_BAR, HomeBar } from "./home-time-dialog";

/** Height of one lane of bars and the padding above and below a row's lanes, in px. */
const LANE_PX = 34;
const ROW_PAD_PX = 8;
/** The driver column beside the week (bar-face.ts sizes the bars' text from the same numbers). */
const NAME_COL: CSSProperties = { gridTemplateColumns: `${NAME_COL_PX}px minmax(0,1fr)` };

/** The loads list's status tones, as a bar: a tinted fill with the tone's edge. */
const BAR_TONE: Record<StatusTone, string> = {
  idle: "border-d-idle bg-[color-mix(in_srgb,var(--d-idle)_16%,var(--raised))]",
  blue: "border-d-blue bg-[color-mix(in_srgb,var(--d-blue)_14%,var(--raised))]",
  warn: "border-d-warn bg-[color-mix(in_srgb,var(--d-warn)_14%,var(--raised))]",
  ok: "border-d-ok bg-[color-mix(in_srgb,var(--d-ok)_14%,var(--raised))]",
  teal: "border-d-teal bg-[color-mix(in_srgb,var(--d-teal)_14%,var(--raised))]",
  violet: "border-d-violet bg-[color-mix(in_srgb,var(--d-violet)_14%,var(--raised))]",
  orange: "border-d-orange bg-[color-mix(in_srgb,var(--d-orange)_14%,var(--raised))]",
  pink: "border-d-pink bg-[color-mix(in_srgb,var(--d-pink)_14%,var(--raised))]",
  bad: "border-d-bad bg-[color-mix(in_srgb,var(--d-bad)_14%,var(--raised))]",
};
/** Delivered loads: quieter than the work ahead. */
const MUTED = "border-line bg-hover text-muted";

const NO_DRIVERS = "No drivers yet. Add drivers to plan their week.";
const NO_MATCH = "No drivers match these filters.";

const pct = (days: number) => (days / WEEK_DAYS) * 100;

const NAV_LINK = "rounded-small border border-line bg-raised px-2.5 py-1 text-secondary no-underline hover:bg-hover";
const SMALL_LINK = "rounded-small border border-line bg-raised px-2 py-0.5 text-secondary font-semibold text-text no-underline hover:bg-hover";

/** A phone's link and touch size for the week's controls (docs/mobile.md: 44px targets). */
const NAV_PHONE = "max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-3";

/**
 * The phone's views of the board (docs/mobile.md, lib/planner/day.ts): which is shown, the chosen
 * day (0 Monday … 6 Sunday) and the links that switch them. Absent: no phone controls (tests of the
 * desktop board).
 */
export interface PlannerPhone {
  view: PlannerView;
  day: number;
  viewHrefs: Record<PlannerView, string>;
  /** The seven days' links, Monday first. */
  dayHrefs: string[];
}

/** Assigning from the board (loads:edit only): each unassigned load's Assign link, and the state when a load is being placed. */
export interface PlannerAssign {
  /** The Assign link of each unassigned load, by id. */
  startHrefFor: Record<string, string>;
  /** `?assigning=` names no load of this week's board: the notice's Close (the URL without it), else null or absent (OPS-8). */
  missingHref?: string | null;
  /** The load being placed (`?assigning=`), or null. */
  current: {
    state: AssigningState;
    cancelHref: string;
    /** Each driver row's "Assign here" (the load card's assign dialog with that driver), by driver id. */
    hereHrefFor: Record<string, string>;
    /** Why a driver cannot be assigned because of his own truck or trailer (unitBlocks), by driver id: shown instead of "Assign here". */
    unitBlockedFor?: Record<string, string>;
    /** Escape cancels (off while a dialog is open: Escape is the dialog's). */
    escape: boolean;
  } | null;
}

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
  /** Absent for a member who may only view loads: the board is read only. */
  assign?: PlannerAssign | null;
  /** The phone's day, week and unassigned views (PlannerPhone). */
  phone?: PlannerPhone | null;
  /** Dispatchers Task 7: the board's filters; absent in tests of the plain board. */
  filters?: PlannerFilterBar | null;
  /** The dispatchers' strip, drawn only with the "all" dispatcher filter. */
  summary?: DispatcherSummaryRow[] | null;
  /** Colleague point 6: dispatch edit may add, change and archive home time. */
  canEditHome?: boolean;
}): ReactNode {
  const { board, week } = p;
  const assign = p.assign ?? null;
  const placing = assign?.current ?? null;
  const phone = p.phone ?? null;
  // Placing a load is done from the driver list: on a phone it shows the day view, not the unassigned list.
  const view: PlannerView | null = phone ? (placing && phone.view === "unassigned" ? "day" : phone.view) : null;
  // Dispatchers Task 7: an empty board under a filter says so, not "No drivers yet".
  const f = p.filters?.value;
  const emptyText = f && (f.dispatcher !== "all" || f.equipment || f.state || f.availableBy) ? NO_MATCH : NO_DRIVERS;
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-[18px] py-3 max-md:px-4">
        <div className="flex flex-wrap items-center gap-3 max-md:flex-nowrap max-md:gap-2">
          <h2 id="planner-week" className="m-0 text-[15px] font-[650] max-md:min-w-0 max-md:flex-1">
            {week.label}
          </h2>
          <nav aria-label="Week" className="flex items-center gap-1.5">
            <Link href={p.weekHrefs.prev} scroll={false} aria-label="Previous week" className={cx(NAV_LINK, NAV_PHONE, "text-text2 max-md:w-11 max-md:justify-center max-md:px-0")}>
              <span className="max-md:hidden">Previous week</span>
              <Icon name="chevron-left" className="md:hidden" />
            </Link>
            <Link href={p.weekHrefs.current} scroll={false} aria-current={week.isCurrent ? "true" : undefined} className={cx(NAV_LINK, NAV_PHONE, week.isCurrent ? "font-semibold text-text" : "text-text2")}>
              This week
            </Link>
            <Link href={p.weekHrefs.next} scroll={false} aria-label="Next week" className={cx(NAV_LINK, NAV_PHONE, "text-text2 max-md:w-11 max-md:justify-center max-md:px-0")}>
              <span className="max-md:hidden">Next week</span>
              <Icon name="chevron-right" className="md:hidden" />
            </Link>
          </nav>
          <p className="m-0 ml-auto text-secondary text-muted max-md:hidden">{assign ? "Assign a load from the list, or on its card" : "Assign drivers on the load card"}</p>
        </div>
        {p.filters ? <BoardFilterForm bar={p.filters} /> : null}
        {p.filters && p.filters.value.dispatcher === "all" && p.summary ? <DispatcherSummary rows={p.summary} pathname={p.filters.pathname} searchParams={p.filters.searchParams} /> : null}
        {phone && view ? <PhoneControls phone={phone} view={view} week={week} unassigned={board.unassigned.length} /> : null}
        <Legend hiddenOnPhone={view !== null && view !== "week"} />
        {placing ? <AssigningBanner state={placing.state} cancelHref={placing.cancelHref} escape={placing.escape} /> : null}
        {assign?.missingHref ? (
          <div data-planner-assigning-missing className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-raised px-3.5 py-2">
            <p role="status" className="m-0 min-w-0 flex-1">
              {ASSIGNING_MISSING_TEXT}
            </p>
            <Link href={assign.missingHref} scroll={false} className={cx(SMALL_LINK, NAV_PHONE)}>
              Close
            </Link>
          </div>
        ) : null}
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_280px] gap-3 max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[minmax(0,1fr)]">
          <Board board={board} week={week} hrefFor={p.hrefFor} selectedId={p.selectedId} placing={placing} canEditHome={!!p.canEditHome} hiddenOnPhone={view !== null && view !== "week"} emptyText={emptyText} />
          <Unassigned
            loads={board.unassigned}
            hrefFor={p.hrefFor}
            selectedId={p.selectedId}
            startHrefFor={assign?.startHrefFor ?? null}
            placingId={placing?.state.loadId ?? null}
            hiddenOnPhone={view !== null && view !== "unassigned"}
          />
          {phone && view === "day" ? (
            <DayList agenda={dayAgenda(board, phone.day, week.boundaries)} week={week} day={phone.day} hrefFor={p.hrefFor} selectedId={p.selectedId} placing={placing} emptyText={emptyText} />
          ) : null}
        </div>
      </div>
      {p.card}
    </div>
  );
}

/** What the bar tones mean, in the loads list's status names (fix wave 1115, item 10a). */
function Legend({ hiddenOnPhone = false }: { hiddenOnPhone?: boolean }): ReactNode {
  return (
    <ul aria-label="Bar colors" className={cx("m-0 -mt-1 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-secondary text-muted", hiddenOnPhone && "max-md:hidden")}>
      {plannerLegend().map((i) => (
        <li key={i.tone} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cx("inline-block h-[10px] w-[16px] rounded-[3px] border-l-[3px]", i.tone === "muted" ? MUTED : BAR_TONE[i.tone])} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** "Choose a driver for …" above the board while a load is being placed, with Cancel (and Escape). */
function AssigningBanner({ state, cancelHref, escape }: { state: AssigningState; cancelHref: string; escape: boolean }): ReactNode {
  return (
    <div data-planner-assigning className="flex flex-wrap items-center gap-3 rounded-[10px] border border-selbar bg-sel px-3.5 py-2">
      <p role="status" className="m-0 min-w-0 flex-1 truncate max-md:whitespace-normal">
        {`Choose a driver for ${state.loadNumber} · ${state.route} · ${state.pickup ? `Pickup ${state.pickup}` : "No dates"}`}
      </p>
      <Link href={cancelHref} scroll={false} aria-label={`Cancel assigning ${state.loadNumber}`} className={cx(SMALL_LINK, NAV_PHONE)}>
        Cancel
      </Link>
      {escape ? <AssigningEscape cancelHref={cancelHref} /> : null}
    </div>
  );
}

type Placing = PlannerAssign["current"];

function Board({
  board,
  week,
  hrefFor,
  selectedId,
  placing,
  canEditHome = false,
  hiddenOnPhone = false,
  emptyText = NO_DRIVERS,
}: {
  board: PlannerBoard;
  week: PlannerWeek;
  hrefFor: Record<string, string>;
  selectedId: string | null;
  placing: Placing;
  canEditHome?: boolean;
  emptyText?: string;
  hiddenOnPhone?: boolean;
}): ReactNode {
  // On a phone the week scrolls sideways inside its own box; the driver column stays (sticky) and is narrower.
  return (
    <section aria-labelledby="planner-week" className={cx("flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-line bg-raised", hiddenOnPhone && "max-md:hidden")}>
      <p className="m-0 border-b border-line px-3 py-2 text-secondary text-muted md:hidden">Swipe sideways for the whole week.</p>
      <div data-testid="planner-scroll" className="min-h-0 flex-1 overflow-auto max-md:overscroll-contain">
        <div style={{ minWidth: BOARD_MIN_PX }}>
          <div className={cx("sticky top-0 z-10 grid border-b border-line bg-raised", PHONE_NAME_COL)} style={NAME_COL}>
            <div className={cx("px-3 py-2 text-label uppercase tracking-[.06em] text-muted", PHONE_STICKY)}>Driver</div>
            <ol aria-label="Days" className="m-0 grid list-none grid-cols-7 p-0">
              {week.days.map((day, i) => {
                const h = dayHeading(day);
                const today = i === week.todayIndex;
                return (
                  <li key={day} aria-current={today ? "date" : undefined} className={cx("border-l border-line px-2.5 py-2 text-secondary", today ? "bg-sel font-[650] text-ok" : "text-muted")}>
                    {`${h.weekday} ${h.date}`}
                    {today ? " · Today" : ""}
                  </li>
                );
              })}
            </ol>
          </div>
          {board.rows.length === 0 ? (
            <p className="m-0 px-3.5 py-6 text-text2">{emptyText}</p>
          ) : (
            <ul aria-label="Drivers" className="m-0 list-none p-0">
              {board.rows.map((r) => (
                <DriverRow key={r.driverId} row={r} todayIndex={week.todayIndex} hrefFor={hrefFor} selectedId={selectedId} placing={placing} canEditHome={canEditHome} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/** Dispatchers Task 7: the row's next availability, co-driver, trailer and dispatcher (each only when known). */
function RowDetails({ row }: { row: PlannerRow }): ReactNode {
  const lines = [
    row.available,
    row.coDriverName ? `Co-driver ${row.coDriverName}` : null,
    row.trailerUnit ? [`Trailer ${row.trailerUnit}`, row.equipment].filter(Boolean).join(" · ") : null,
    row.dispatcherName ? `Dispatcher ${row.dispatcherName}` : null,
  ].filter((l): l is string => l !== null);
  return lines.map((l) => (
    <span key={l} className="truncate text-secondary text-muted" title={l}>
      {l}
    </span>
  ));
}

/** Colleague point 6: the driver's status today as a chip, and where the truck was last seen. */
function RowStatus({ row }: { row: PlannerRow }): ReactNode {
  return (
    <>
      <span data-planner-status={row.status} className="flex items-center gap-1.5 text-secondary">
        <StatusDot tone={row.statusTone} />
        <span>{row.statusLabel}</span>
      </span>
      <span className="truncate text-secondary text-muted" title={row.location}>
        {row.location}
      </span>
    </>
  );
}

function DriverRow({
  row,
  todayIndex,
  hrefFor,
  selectedId,
  placing,
  canEditHome,
}: {
  row: PlannerRow;
  todayIndex: number | null;
  hrefFor: Record<string, string>;
  selectedId: string | null;
  placing: Placing;
  canEditHome: boolean;
}): ReactNode {
  const here = placing ? placing.hereHrefFor[row.driverId] : undefined;
  const busy = !!placing && placing.state.busyDriverIds.includes(row.driverId);
  const blocked = row.assignBlocked ?? placing?.unitBlockedFor?.[row.driverId] ?? null;
  return (
    <li data-planner-row={row.driverNumber} className={cx("grid border-b border-line2", PHONE_NAME_COL)} style={NAME_COL}>
      <div className={cx("flex min-w-0 flex-col justify-center gap-0.5 border-r border-line2 px-3 py-2", PHONE_STICKY)}>
        <span className="truncate font-semibold">{row.name}</span>
        <RowStatus row={row} />
        {placing && blocked ? (
          // Company rules: the server would refuse this driver or his own unit; say why instead of offering Assign here.
          <span data-planner-assign-blocked className="text-secondary text-bad [overflow-wrap:anywhere]">
            {blocked}
          </span>
        ) : placing && here ? (
          <Link
            data-planner-assign-here
            href={here}
            scroll={false}
            aria-label={`Assign ${placing.state.loadNumber} to ${row.name}${busy ? ", busy at that time" : ""}${row.assignWarning ? `, ${row.assignWarning.toLowerCase()}` : ""}`}
            className={cx(SMALL_LINK, "flex w-fit items-center gap-1.5 max-md:min-h-11")}
          >
            Assign here
            {busy ? <Pill tone="warn">Busy</Pill> : null}
            {row.assignWarning ? <Pill tone="warn">In repair</Pill> : null}
          </Link>
        ) : null}
        <span className="truncate text-secondary text-muted">
          {row.truckUnit ? `Truck ${row.truckUnit}` : "No truck"}
          {row.free ? " · Free this week" : ""}
        </span>
        <RowDetails row={row} />
        {canEditHome && !placing ? <AddHomeTime driverId={row.driverId} driverName={row.name} /> : null}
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
            <div key={i} className={cx("border-l border-line", i === todayIndex && "bg-sel")} />
          ))}
        </div>
        {row.homeBars.map((h) => (
          // Behind the loads: a whole-day band the row's height.
          <HomeBar
            key={h.id}
            bar={h}
            driverId={row.driverId}
            driverName={row.name}
            canEdit={canEditHome}
            style={{ left: `calc(${pct(h.from)}% + 1px)`, width: `calc(${pct(h.to - h.from)}% - 2px)`, top: 2, bottom: 2 }}
          />
        ))}
        {row.bars.map((b) => (
          <Bar key={b.loadId} bar={b} href={hrefFor[b.loadId] ?? "#"} selected={b.loadId === selectedId} />
        ))}
      </div>
    </li>
  );
}

function Bar({ bar, href, selected }: { bar: PlannerBar; href: string; selected: boolean }): ReactNode {
  const { face } = bar;
  return (
    <Link
      data-planner-bar
      data-lane={bar.lane}
      data-continues={bar.before && bar.after ? "both" : bar.before ? "before" : bar.after ? "after" : undefined}
      data-face={face.mode}
      data-conflict={bar.conflict ? "" : undefined}
      href={href}
      scroll={false}
      aria-label={bar.label}
      title={bar.label}
      aria-current={selected ? "true" : undefined}
      className={cx(
        "absolute flex h-[28px] items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-small border-l-[3px] text-secondary no-underline",
        face.mode === "full" ? "px-2" : "px-1",
        bar.muted ? MUTED : cx(BAR_TONE[bar.tone], "text-text"),
        bar.before && "rounded-l-none",
        bar.after && "rounded-r-none",
        selected ? "ring-2 ring-selbar" : bar.conflict && "ring-2 ring-d-bad",
      )}
      style={{ left: `calc(${pct(bar.from)}% + 2px)`, width: `calc(${pct(bar.to - bar.from)}% - 4px)`, minWidth: MIN_BAR_PX, top: ROW_PAD_PX + bar.lane * LANE_PX }}
    >
      {bar.before ? <span aria-hidden="true">‹</span> : null}
      {face.mode === "full" ? (
        <>
          <span className="num font-semibold">{face.text}</span>
          <span className="truncate">{bar.route}</span>
        </>
      ) : face.mode === "tail" ? (
        <span aria-hidden="true" className="num font-semibold">
          {face.text}
        </span>
      ) : null}
      {bar.after ? (
        <span aria-hidden="true" className="ml-auto">
          ›
        </span>
      ) : null}
    </Link>
  );
}

function Unassigned({
  loads,
  hrefFor,
  selectedId,
  startHrefFor,
  placingId,
  hiddenOnPhone = false,
}: {
  loads: UnassignedLoad[];
  hrefFor: Record<string, string>;
  selectedId: string | null;
  startHrefFor: Record<string, string> | null;
  placingId: string | null;
  hiddenOnPhone?: boolean;
}): ReactNode {
  return (
    <section aria-labelledby="planner-unassigned" className={cx("flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line bg-raised", hiddenOnPhone && "max-md:hidden")}>
      <h2 id="planner-unassigned" className="m-0 flex items-center gap-1.5 px-3.5 pt-3 pb-2 text-[13.5px] font-[650]">
        Unassigned
        <span className="num font-normal text-muted">{`· ${loads.length}`}</span>
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 max-md:overscroll-contain">
        {loads.length === 0 ? (
          <p className="m-0 px-3.5 py-4 text-text2">Every load this week has a driver.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {loads.map((l) => {
              const placing = l.loadId === placingId;
              const on = l.loadId === selectedId || placing;
              const start = startHrefFor?.[l.loadId];
              return (
                <li key={l.loadId} className="relative" data-assigning={placing ? "true" : undefined}>
                  <Link
                    data-planner-unassigned
                    href={hrefFor[l.loadId] ?? "#"}
                    scroll={false}
                    aria-label={l.label}
                    aria-current={on ? "true" : undefined}
                    className={cx("flex flex-col gap-0.5 border-l-2 px-3.5 py-2 text-text no-underline hover:bg-hover max-md:py-2.5", on ? "border-selbar bg-sel" : "border-transparent")}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="num font-semibold">{l.loadNumber}</span>
                      <span className="ml-auto flex items-center gap-1.5 text-secondary text-muted">
                        <StatusDot tone={l.tone} />
                        {l.statusLabel}
                      </span>
                    </span>
                    <span className={cx("truncate", startHrefFor && "max-md:pr-24")}>{l.route}</span>
                    <span className={cx("truncate text-secondary text-muted", startHrefFor && "pr-[76px] max-md:pr-24")}>{[l.pickup ? `Pickup ${l.pickup}` : "No dates", l.customer].join(" · ")}</span>
                  </Link>
                  {placing ? (
                    <span className="absolute right-3.5 bottom-2 text-secondary font-semibold text-text max-md:bottom-4">Assigning</span>
                  ) : start ? (
                    <Link
                      href={start}
                      scroll={false}
                      aria-label={`Assign ${l.loadNumber} to a driver`}
                      className={cx(SMALL_LINK, "absolute right-3.5 bottom-1.5 max-md:bottom-2 max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-4")}
                    >
                      Assign
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** On a phone the driver column of the week is narrower than a desktop's (the inline style is NAME_COL_PX). */
const PHONE_NAME_COL = "max-md:grid-cols-[136px_minmax(0,1fr)]!";
/** The driver column stays in view while the week scrolls sideways (phone). */
const PHONE_STICKY = "max-md:sticky max-md:left-0 max-md:z-[2] max-md:bg-raised";

const VIEW_LABEL: Record<PlannerView, string> = { day: "Day", week: "Week", unassigned: "Unassigned" };

/** The phone's view switch (Day, Week, Unassigned) and, in the day view, the week's seven days as chips. Phone only. */
function PhoneControls({ phone, view, week, unassigned }: { phone: PlannerPhone; view: PlannerView; week: PlannerWeek; unassigned: number }): ReactNode {
  return (
    <div className="flex flex-col gap-2 md:hidden">
      <nav aria-label="Planner view" className="grid grid-cols-3 overflow-hidden rounded-control border border-line bg-raised">
        {PLANNER_VIEWS.map((v, k) => (
          <Link
            key={v}
            href={phone.viewHrefs[v]}
            scroll={false}
            aria-current={view === v ? "true" : undefined}
            aria-label={v === "unassigned" ? `Unassigned, ${unassigned}` : undefined}
            className={cx(
              "flex min-h-11 items-center justify-center gap-1 px-2 text-[14px] no-underline",
              k > 0 && "border-l border-line",
              view === v ? "bg-sel font-semibold text-text" : "text-text2 active:bg-hover",
            )}
          >
            {VIEW_LABEL[v]}
            {v === "unassigned" ? <span className={cx("num font-normal", unassigned > 0 ? "text-warn" : "text-muted")}>{unassigned}</span> : null}
          </Link>
        ))}
      </nav>
      {view === "day" ? (
        <nav aria-label="Day" className="grid grid-cols-7 gap-0.5">
          {week.days.map((d, i) => {
            const h = dayHeading(d);
            const on = i === phone.day;
            const today = i === week.todayIndex;
            return (
              <Link
                key={d}
                href={phone.dayHrefs[i]}
                scroll={false}
                aria-current={on ? "true" : undefined}
                aria-label={`${h.weekday} ${h.date}${today ? ", today" : ""}`}
                className={cx(
                  "flex min-h-[52px] min-w-0 flex-col items-center justify-center rounded-control border text-center no-underline",
                  on ? "border-selbar bg-sel text-text" : "border-transparent text-text2 active:bg-hover",
                )}
              >
                <span className={cx("text-[11px] uppercase tracking-[.06em]", today ? "font-[650] text-ok" : "text-muted")}>{h.weekday}</span>
                <span className={cx("num text-[16px]", on ? "font-[650]" : "font-normal")}>{h.date.split("/")[1]}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}

/** The phone's day view: every driver with what he does on the chosen day (a load, its route and times) or Free. */
function DayList({
  agenda,
  week,
  day,
  hrefFor,
  selectedId,
  placing,
  emptyText = NO_DRIVERS,
}: {
  agenda: DayRow[];
  week: PlannerWeek;
  day: number;
  hrefFor: Record<string, string>;
  selectedId: string | null;
  emptyText?: string;
  placing: Placing;
}): ReactNode {
  const h = dayHeading(week.days[day]);
  const label = `${h.weekday} ${h.date}${day === week.todayIndex ? " · Today" : ""}`;
  const free = freeOnDay(agenda);
  return (
    <section aria-labelledby="planner-day" data-planner-day="" className="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-line bg-raised md:hidden">
      <h2 id="planner-day" className="m-0 flex items-baseline gap-2 border-b border-line px-3.5 py-2.5 text-[15px] font-[650]">
        {label}
        <span className="num ml-auto text-secondary font-normal text-muted">{agenda.length === 0 ? "" : free === 1 ? "1 driver free" : `${free} drivers free`}</span>
      </h2>
      {agenda.length === 0 ? (
        <p className="m-0 px-3.5 py-6 text-text2">{emptyText}</p>
      ) : (
        <ul aria-label={`Drivers on ${label}`} className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain p-0">
          {agenda.map((d) => (
            <DayDriver key={d.row.driverId} d={d} hrefFor={hrefFor} selectedId={selectedId} placing={placing} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DayDriver({ d, hrefFor, selectedId, placing }: { d: DayRow; hrefFor: Record<string, string>; selectedId: string | null; placing: Placing }): ReactNode {
  const { row } = d;
  const here = placing ? placing.hereHrefFor[row.driverId] : undefined;
  const busy = !!placing && placing.state.busyDriverIds.includes(row.driverId);
  // The same rule and words as the week's row (DriverRow): the board's own refusal, else the unit papers'.
  const blocked = row.assignBlocked ?? placing?.unitBlockedFor?.[row.driverId] ?? null;
  return (
    <li data-planner-day-row={row.driverNumber} className="flex flex-col gap-1.5 border-b border-line2 px-3.5 py-2.5 last:border-b-0">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate font-semibold">{row.name}</span>
        <span className="num flex-none text-secondary text-muted">{row.truckUnit ? `Truck ${row.truckUnit}` : "No truck"}</span>
      </div>
      <RowStatus row={row} />
      {d.home ? (
        <span data-planner-day-home data-conflict={d.home.conflict ? "" : undefined} className={cx(HOME_BAR, "py-1.5 text-secondary", d.home.conflict && "ring-2 ring-d-bad")}>
          {d.home.label}
          {d.home.note ? ` · ${d.home.note}` : ""}
        </span>
      ) : null}
      {placing && blocked ? (
        <span data-planner-day-blocked className="text-secondary text-bad [overflow-wrap:anywhere]">
          {blocked}
        </span>
      ) : placing && here ? (
        <Link
          data-planner-day-assign
          href={here}
          scroll={false}
          aria-label={`Assign ${placing.state.loadNumber} to ${row.name}${busy ? ", busy at that time" : ""}${row.assignWarning ? `, ${row.assignWarning.toLowerCase()}` : ""}`}
          className={cx(SMALL_LINK, "flex min-h-11 w-fit items-center gap-1.5 px-3.5")}
        >
          Assign here
          {busy ? <Pill tone="warn">Busy</Pill> : null}
          {row.assignWarning ? <Pill tone="warn">In repair</Pill> : null}
        </Link>
      ) : null}
      {d.bars.map((b) => (
        <Link
          key={b.loadId}
          data-planner-day-load
          href={hrefFor[b.loadId] ?? "#"}
          scroll={false}
          aria-label={b.label}
          aria-current={b.loadId === selectedId ? "true" : undefined}
          className={cx(
            "flex min-h-11 flex-col gap-0.5 rounded-small border-l-[3px] px-2.5 py-1.5 no-underline",
            b.muted ? MUTED : cx(BAR_TONE[b.tone], "text-text"),
            b.loadId === selectedId && "ring-2 ring-selbar",
          )}
        >
          <span className="flex items-baseline gap-2">
            <span className="num font-semibold">{b.loadNumber}</span>
            <span className="ml-auto text-secondary text-text2">{b.statusLabel}</span>
          </span>
          <span className="truncate">{b.route}</span>
          <span className="num truncate text-secondary text-muted">{b.dates}</span>
        </Link>
      ))}
      {d.undated.length > 0 ? (
        <span className="text-secondary">
          <span className="text-muted">No dates: </span>
          {d.undated.map((c, k) => (
            <span key={c.loadId}>
              {k > 0 ? ", " : ""}
              <Link href={hrefFor[c.loadId] ?? "#"} scroll={false} aria-label={c.label} aria-current={c.loadId === selectedId ? "true" : undefined} className="num inline-flex min-h-11 items-center text-text underline">
                {c.loadNumber}
              </Link>
            </span>
          ))}
        </span>
      ) : null}
      {d.free ? <span className="text-secondary text-muted">Free</span> : null}
    </li>
  );
}
