import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { liveCardSlots } from "@/components/live/card-slots";
import { LoadCard } from "@/components/loads/load-card";
import { loadCardExtras } from "@/components/loads/load-card-extras";
import { LoadDialogs } from "@/components/loads/load-dialogs";
import { LoadNotFound } from "@/components/loads/load-not-found";
import { PlannerScreen, type PlannerAssign, type PlannerPhone } from "@/components/planner/planner-screen";
import { TopBar } from "@/components/shell/top-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { cardLiveInfo } from "@/lib/dispatch/live-queries";
import { listDispatcherOptions } from "@/lib/dispatchers/queries";
import { todayIn } from "@/lib/format/datetime";
import { accountingSwitchedOff, billingSwitchedOff } from "@/lib/loads/card";
import { getLoadProfit } from "@/lib/profit/queries";
import { getLoadDetail, getLoadFormOptions } from "@/lib/loads/queries";
import { currentStopIndex } from "@/lib/loads/status-machine";
import { ASSIGN_DRIVER_PARAM, LOAD_DIALOG_PARAMS } from "@/lib/loads/urls";
import { ASSIGNING_PARAM, homeBlocks, readAssigning, unitBlocks } from "@/lib/planner/assigning";
import { tripDays } from "@/lib/planner/home-time";
import { buildBoard } from "@/lib/planner/board";
import { dayOfInstant, plannerDay, plannerView, PLANNER_VIEWS, type PlannerView } from "@/lib/planner/day";
import { applyBoardFilters, boardTitle, parseBoardFilters } from "@/lib/planner/filters";
import { tripSpan } from "@/lib/planner/span";
import { getDispatcherSummary, getHomePeriods, getPlannerData, getPlannerHomeData } from "@/lib/planner/queries";
import { plannerWeek } from "@/lib/planner/week";
import { withParams } from "@/lib/shell/params";

export const metadata: Metadata = { title: "Planner · TMS" };

const PATHNAME = "/planner";
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Choosing a load or another week closes any open dialog. */
const CLOSE_DIALOGS = Object.fromEntries(LOAD_DIALOG_PARAMS.map((k) => [k, null])) as Record<string, null>;

/**
 * The Planner board (Phase 9, the mockup's direction B): the week by drivers,
 * the loads without a driver on the side, the shared load card on `?id=`
 * (assigning happens there). Guarded by dispatch:view like the live map; the
 * loads live in the loads views, so without loads:view the screen says so.
 * The week is `?week=<Monday>` in the room's zone; every read is bound to the
 * active room. No action of its own.
 *
 * Assigning from the board (loads:edit): an unassigned load's Assign puts the
 * board in the assigning state (`?assigning=<load id>`); a driver row's
 * "Assign here" opens the load card's own assign dialog with that driver
 * preselected (`?id=<load>&assign=1&assign_driver=<driver>`), so the write is
 * assignLoad as everywhere. A value that names no unassigned load of this
 * room and week (assigned since: the dialog's success lands here), or without
 * the edit right, is removed from the URL by a redirect; one that names no
 * load read for the week (unknown, another room's, malformed, another week's)
 * gets a notice on the board instead (OPS-8).
 *
 * On a phone (docs/mobile.md) the same board opens on one day (`?day=`):
 * each driver with what he does that day; the week matrix (`?view=week`,
 * scrolling sideways in its box) and the unassigned loads
 * (`?view=unassigned`) are the other two views. A desktop ignores both.
 */
export default async function PlannerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireModule("dispatch");
  const sp = await searchParams;
  if (!hasModuleAccess(s, "loads", "view")) {
    return (
      <>
        <TopBar title="Planner" />
        <EmptyState title="Planner needs access to Loads" body="Ask an admin to give you view access to Loads." />
      </>
    );
  }

  const organizationId = s.organization.id;
  const now = new Date();
  const week = plannerWeek(first(sp.week), todayIn(s.timezone, now), s.timezone);
  const [data, members, home] = await Promise.all([
    getPlannerData(organizationId, week.boundaries),
    listDispatcherOptions(organizationId),
    getPlannerHomeData(organizationId, week.days[0], week.days[week.days.length - 1]),
  ]);
  // Dispatchers Task 7 (decision 264): everyone sees every driver; "My board" is only the default for a member who dispatches someone.
  const meMemberId = s.member?.id ?? "";
  const filters = parseBoardFilters(sp, meMemberId !== "" && data.drivers.some((d) => d.dispatcher_member_id === meMemberId));
  const drivers = applyBoardFilters(data.drivers, filters, meMemberId, s.timezone);
  const summary = filters.dispatcher === "all" ? await getDispatcherSummary(organizationId) : null;
  const board = buildBoard({ drivers, loads: data.loads, states: home.states, homes: home.homes, boundaries: week.boundaries, tz: s.timezone, now });
  const canEdit = hasModuleAccess(s, "loads", "edit");
  const { assigning, drop, missing } = readAssigning({ value: first(sp[ASSIGNING_PARAM]), canEdit, board, loads: data.loads });
  if (drop) redirect(withParams(PATHNAME, sp, { [ASSIGNING_PARAM]: null }));

  const ids = [...board.rows.flatMap((r) => [...r.bars.map((b) => b.loadId), ...r.undated.map((c) => c.loadId)]), ...board.unassigned.map((u) => u.loadId)];
  const hrefFor = Object.fromEntries(ids.map((id) => [id, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id })]));
  // Another week closes the card and any dialog; "This week" drops the parameter. A phone's chosen day belongs to its week.
  const weekHref = (monday: string | null) => withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: null, [ASSIGNING_PARAM]: null, day: null, week: monday === week.current ? null : monday });
  const weekHrefs = { prev: weekHref(week.prev), current: weekHref(null), next: weekHref(week.next) };

  // The drivers whose own truck or trailer the server would refuse (the pickers' list and rule); a failed read only loses the notes.
  let unitBlockedFor: Record<string, string> = {};
  if (assigning) {
    try {
      unitBlockedFor = unitBlocks(await getLoadFormOptions(organizationId, assigning.loadId));
    } catch (e) {
      console.error("[planner] unit papers read failed:", e instanceof Error ? e.message : e);
    }
    // Home time on the load's own trip days (0051), read for those days even when the trip leaves the week.
    const placed = data.loads.find((l) => l.id === assigning.loadId);
    const days = placed ? tripDays(placed, s.timezone) : null;
    if (placed && days) {
      try {
        unitBlockedFor = { ...homeBlocks(await getHomePeriods(organizationId, days.from, days.to), placed, s.timezone), ...unitBlockedFor };
      } catch (e) {
        console.error("[planner] home time read failed:", e instanceof Error ? e.message : e);
      }
    }
  }

  const openId = first(sp.id) ?? null;
  // The assign dialog of the load being placed is open: Escape is the dialog's.
  const dialogOpen = LOAD_DIALOG_PARAMS.some((k) => sp[k] !== undefined);
  const assign: PlannerAssign | null = canEdit
    ? {
        // On a phone, placing a load is done from the day's driver list (`view` dropped: the day view).
        startHrefFor: Object.fromEntries(board.unassigned.map((u) => [u.loadId, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: null, view: null, [ASSIGNING_PARAM]: u.loadId })])),
        // An `?assigning=` that names no load of this week's board says so (OPS-8); Close removes it.
        missingHref: missing ? withParams(PATHNAME, sp, { [ASSIGNING_PARAM]: null }) : null,
        current: assigning
          ? {
              state: assigning,
              cancelHref: withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, [ASSIGNING_PARAM]: null }),
              // A driver the server would refuse (assignBlocked) gets no link: the row says why instead.
              hereHrefFor: Object.fromEntries(
                board.rows
                  .filter((r) => r.assignBlocked === null && unitBlockedFor[r.driverId] === undefined)
                  .map((r) => [r.driverId, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: assigning.loadId, assign: "1", [ASSIGN_DRIVER_PARAM]: r.driverId })]),
              ),
              unitBlockedFor,
              escape: !dialogOpen,
            }
          : null,
      }
    : null;

  let card: ReactNode = null;
  if (openId) {
    const detail = await getLoadDetail(organizationId, openId);
    if (detail) {
      const profit = (await getLoadProfit(s, [detail.load.id]))?.[0] ?? null;
      // A failed telematics read leaves the card without its live additions (logged), as on /loads.
      const live = await cardLiveInfo(organizationId, detail.load, detail.stops, now);
      const at = currentStopIndex(detail.stops);
      const current = at === null ? null : detail.stops[at];
      card = (
        <LoadCard
          detail={detail}
          can={{ edit: canEdit, bill: hasModuleAccess(s, "accounting", "edit"), accountingView: hasModuleAccess(s, "accounting", "view"), billingOff: billingSwitchedOff(s), accountingOff: accountingSwitchedOff(s) }}
          tz={s.timezone}
          displayTz={s.displayTimezone}
          pathname={PATHNAME}
          searchParams={sp}
          profit={profit}
          slots={live ? liveCardSlots(live, current?.place_timezone ?? s.timezone, current?.id ?? null, s.displayTimezone, now) : undefined}
          extras={await loadCardExtras(s, detail.load, now)}
        />
      );
    } else {
      // The same sentence as /loads for a missing, another company's or malformed id; Close keeps the week.
      card = <LoadNotFound pathname={PATHNAME} searchParams={sp} />;
    }
  }

  // The phone's views (lib/planner/day.ts): Day (the default), Week and Unassigned, and the day shown;
  // while a load is placed without a chosen day, the day of its first pickup.
  const placingRow = assigning ? data.loads.find((l) => l.id === assigning.loadId) : undefined;
  const placingSpan = placingRow ? tripSpan(placingRow) : null;
  const phone: PlannerPhone = {
    view: plannerView(first(sp.view)),
    day: plannerDay(first(sp.day), week, placingSpan ? dayOfInstant(placingSpan.start, week.boundaries) : null),
    viewHrefs: Object.fromEntries(PLANNER_VIEWS.map((v) => [v, withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: null, view: v === "day" ? null : v })])) as Record<PlannerView, string>,
    dayHrefs: week.days.map((d) => withParams(PATHNAME, sp, { ...CLOSE_DIALOGS, id: null, day: d })),
  };

  const c = board.counts;
  return (
    <>
      <TopBar
        title={boardTitle(filters)}
        kpis={[
          { label: "Drivers", value: String(c.drivers) },
          { label: "No load this week", value: String(c.free) },
          { label: "Unassigned loads", value: String(c.unassigned), tone: c.unassigned > 0 ? "warn" : undefined },
        ]}
      />
      <PlannerScreen
        board={board}
        week={week}
        weekHrefs={weekHrefs}
        hrefFor={hrefFor}
        selectedId={openId}
        card={card}
        assign={assign}
        phone={phone}
        filters={{
          value: filters,
          dispatchers: [
            ...(meMemberId ? [{ value: "me", label: "My drivers" }] : []),
            { value: "all", label: "All dispatchers" },
            { value: "none", label: "No dispatcher" },
            ...members.map((m) => ({ value: m.id, label: m.name })),
          ],
          pathname: PATHNAME,
          searchParams: sp,
        }}
        summary={summary}
        canEditHome={hasModuleAccess(s, "dispatch", "edit")}
      />
      <LoadDialogs session={s} pathname={PATHNAME} searchParams={sp} />
    </>
  );
}
