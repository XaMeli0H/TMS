import type { Metadata } from "next";
import { ReportsTabs } from "@/components/reports/reports-tabs";
import { StatsScreen } from "@/components/reports/stats-screen";
import { TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn, zoneShortLabel } from "@/lib/format/datetime";
import { ownershipMonths, parseStatsState, resolveDay, resolveWeeks, weekPair } from "@/lib/reports/stats";
import { enteredStats, expenseMonthlyStats, expenseWeeklyStats, maintenanceStats, movedStats, ownershipStats, salesStats, trucksByHour, weeklyStats } from "@/lib/reports/stats-charts";
import {
  getStatsDeliveringFuel,
  getStatsEntered,
  getStatsExpenses,
  getStatsExpensesMonthly,
  getStatsMaintenance,
  getStatsMoved,
  getStatsOwnership,
  getStatsSales,
  getStatsTrucksByHour,
  getStatsWeekly,
} from "@/lib/reports/stats-queries";

export const metadata: Metadata = { title: "Stats · Reports · TMS" };

/**
 * Reports › Stats (Phase 6b): the active room's charts — this week against
 * last week (Sunday to Saturday), the weekly trends over the range in the URL
 * (`weeks`, or `from`–`to`) with the fuel and tolls of the same weeks, fuel
 * by month, the fleet by month and trucks by hour of `day`.
 * Guarded at reports view; the days are the room's (todayIn of its zone).
 */
export default async function StatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("reports", "view");
  const state = parseStatsState(await searchParams);
  const organizationId = session.organization.id;
  const today = todayIn(session.timezone);
  const pair = weekPair(today);
  const twoWeeks = { from: pair.lastWeek.from, to: pair.thisWeek.to };
  const range = resolveWeeks(state, today);
  const day = resolveDay(state, today);
  const months = ownershipMonths(today);
  const [entered, delivered, pickedUp, weekly, sales, maintenance, ownership, hours, expenses, expensesMonthly, deliveringFuel] = await Promise.all([
    getStatsEntered(organizationId, twoWeeks),
    getStatsMoved(organizationId, twoWeeks, "delivered"),
    getStatsMoved(organizationId, twoWeeks, "picked_up"),
    getStatsWeekly(organizationId, range),
    getStatsSales(organizationId, range),
    getStatsMaintenance(organizationId, range),
    getStatsOwnership(organizationId, months),
    getStatsTrucksByHour(organizationId, day),
    getStatsExpenses(organizationId, range),
    getStatsExpensesMonthly(organizationId, months),
    getStatsDeliveringFuel(organizationId, range),
  ]);
  return (
    <>
      <TopBar title="Reports" />
      <ReportsTabs active="stats" />
      <StatsScreen
        state={state}
        today={today}
        pair={pair}
        entered={enteredStats(entered, pair)}
        delivered={movedStats(delivered, pair)}
        pickedUp={movedStats(pickedUp, pair)}
        range={range}
        weekly={weeklyStats(weekly, range.weeks)}
        sales={salesStats(sales, range.weeks)}
        maintenance={maintenanceStats(maintenance, range.weeks)}
        expenses={expenseWeeklyStats(expenses, weekly, range.weeks, deliveringFuel)}
        fuelByMonth={expenseMonthlyStats(expensesMonthly, months.months)}
        ownership={ownershipStats(ownership, months.months)}
        day={day}
        // The hours are the room's day, counted by the database in the room's zone: labelled in it (a business chart, not the reader's zone).
        hours={trucksByHour(hours, session.timezone)}
        hoursZone={zoneShortLabel(session.timezone)}
        canLoads={hasModuleAccess(session, "loads", "view")}
      />
    </>
  );
}
