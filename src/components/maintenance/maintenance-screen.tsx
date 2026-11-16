import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { FIELD_CLASS } from "@/components/ui/input";
import { ChoiceFilter } from "@/components/grid/choice-filter";
import { FILTER_CHIP } from "@/components/grid/filter-chip";
import { Tabs } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import { unitKey } from "@/lib/maintenance/form";
import { MAINTENANCE_TABS, REPAIR_KINDS, REPAIR_URGENCIES, unitLabel, type MaintenanceTab } from "@/lib/maintenance/model";
import { daysInWork, maintenanceExportHref, maintenanceHref, MAINTENANCE_PATH, MAX_MAINTENANCE_SEARCH, type MaintenanceState, type MaintenanceTotals } from "@/lib/maintenance/screen";
import type { RepairOrderListRow, RepairUnitOption } from "@/types/database";
import { RepairStatusPill, UrgencyLabel } from "./repair-card";

const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50";
const TH = "border-b border-line px-2 py-2 font-normal first:pl-[18px] last:pr-[18px]";
const TD = "border-b border-line px-2 py-2 align-top first:pl-[18px] last:pr-[18px]";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The totals line of a tab ("3 repair orders · $1,250.00"). */
export function maintenanceTotalsText(t: MaintenanceTotals): string {
  return `${plural(t.count, "repair order", "repair orders")} · ${formatCents(t.total_cents)}`;
}

const EMPTY: Record<MaintenanceTab, { title: string; body: string }> = {
  open: { title: "Nothing open", body: "Problems reported on trucks and trailers wait here until the work is completed." },
  completed: { title: "No completed repairs", body: "Repair orders completed with their costs are listed here." },
  cancelled: { title: "No cancelled repairs", body: "Repair orders cancelled before completion are kept here." },
  all: { title: "No repair orders yet", body: "Report a problem from a truck or trailer, or here." },
};

export type MaintenanceData = { rows: RepairOrderListRow[]; total: number; page: number; pageSize: number };

/**
 * The Maintenance screen (Phase 8): the tabs with their counts, the search
 * and filters, the tab's totals over every row, the table of the page and
 * the CSV export. A repair order's number opens its card (`?id=`); people
 * with maintenance edit (`canEdit`) get Report a problem. `today` is todayIn
 * of the room.
 */
export function MaintenanceScreen(p: {
  state: MaintenanceState;
  counts: Record<MaintenanceTab, number>;
  totals: MaintenanceTotals;
  data: MaintenanceData;
  units: RepairUnitOption[];
  canEdit: boolean;
  today: string;
  selectedId: string | null;
}) {
  const { state, counts, totals, data, units, canEdit, today, selectedId } = p;
  const pageCount = Math.max(1, Math.ceil(data.total / data.pageSize));
  const filtering = state.q !== "" || state.unit !== "" || state.kind !== "" || state.urgency !== "";
  const clear = maintenanceHref(state, { q: "", unit: "", kind: "", urgency: "" });

  let body: ReactNode;
  if (data.total === 0) {
    body = filtering ? (
      <EmptyState
        title="No matches"
        body={`Nothing in ${MAINTENANCE_TABS.find((t) => t.key === state.tab)!.label} matches the search and filters.`}
        action={
          <Link href={clear} className={buttonClass("secondary")}>
            Clear filters
          </Link>
        }
      />
    ) : (
      <EmptyState {...EMPTY[state.tab]} />
    );
  } else if (data.rows.length === 0) {
    body = (
      <EmptyState
        title="This page is past the end"
        body={`The list has ${plural(pageCount, "page", "pages")}.`}
        action={
          <Link href={maintenanceHref(state, { page: pageCount })} className={buttonClass("secondary")}>
            Go to page {pageCount}
          </Link>
        }
      />
    );
  } else {
    body = (
      // Narrow (the card open beside it): the table keeps its columns and scrolls sideways inside the panel.
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <table className="num w-full min-w-[880px] border-collapse text-left">
          <thead className="sticky top-0 bg-panel">
            <tr className="text-label uppercase tracking-[.06em] text-muted">
              <th scope="col" className={TH}>Number</th>
              <th scope="col" className={TH}>Unit</th>
              <th scope="col" className={TH}>Problem</th>
              <th scope="col" className={TH}>Status</th>
              <th scope="col" className={TH}>Urgency</th>
              <th scope="col" className={TH}>Vendor</th>
              <th scope="col" className={TH}>Planned</th>
              <th scope="col" className={`${TH} text-right`}>Cost</th>
              <th scope="col" className={`${TH} text-right`}>Days</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => {
              const days = daysInWork(r, today);
              return (
                <tr key={r.id} data-row="" data-row-id={r.id} aria-selected={r.id === selectedId || undefined} className={r.id === selectedId ? "bg-hover" : undefined}>
                  <td className={`${TD} whitespace-nowrap font-semibold`}>
                    <Link href={maintenanceHref(state, {}, { id: r.id })} scroll={false} className="text-text underline-offset-2 hover:underline">
                      {r.ro_number}
                    </Link>
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{unitLabel(r.unit_type, r.unit_number)}</td>
                  <td className={TD} title={r.problem}>
                    <div className="max-w-[320px] truncate">{r.problem}</div>
                  </td>
                  <td className={TD}>
                    <RepairStatusPill status={r.status} />
                  </td>
                  <td className={TD}>
                    <UrgencyLabel urgency={r.urgency} />
                  </td>
                  <td className={`${TD} text-text2`} title={r.vendor ?? undefined}>
                    <div className="max-w-[180px] truncate">{r.vendor ?? "—"}</div>
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{r.scheduled_on ? formatDate(r.scheduled_on) : "—"}</td>
                  <td className={`${TD} whitespace-nowrap text-right`}>{r.total_cents === null ? "—" : formatCents(r.total_cents)}</td>
                  <td className={`${TD} text-right`}>{days === null ? "—" : days}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs label="Views" active={state.tab} items={MAINTENANCE_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: maintenanceHref(state, { tab: t.key }) }))} />
      {/* One compact row, as the grid lists (Safety) draw theirs: search, one chip per filter, then the totals and tools (fix wave 1115, item 3). */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-[18px] py-2">
        <form action={MAINTENANCE_PATH} method="get" role="search" aria-label="Search repair orders" className="flex items-center gap-2">
          {state.tab !== "open" ? <input type="hidden" name="tab" value={state.tab} /> : null}
          {state.unit ? <input type="hidden" name="unit" value={state.unit} /> : null}
          {state.kind ? <input type="hidden" name="kind" value={state.kind} /> : null}
          {state.urgency ? <input type="hidden" name="urgency" value={state.urgency} /> : null}
          <span className="relative">
            <Icon name="search" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input
              key={`q${state.q}`}
              type="search"
              name="q"
              aria-label="Search by number, unit, problem or vendor"
              title="Search by number, unit, problem or vendor"
              placeholder="Search repair orders"
              defaultValue={state.q}
              maxLength={MAX_MAINTENANCE_SEARCH}
              className={`${FIELD_CLASS} w-52! py-1 pl-8`}
            />
          </span>
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>
        <ChoiceFilter
          label="Unit"
          value={state.unit}
          clearHref={maintenanceHref(state, { unit: "" })}
          options={units.map((u) => {
            const value = unitKey(u.unit_type, u.id);
            return { value, label: unitLabel(u.unit_type, u.unit_number), href: maintenanceHref(state, { unit: value }) };
          })}
        />
        <ChoiceFilter
          label="Kind"
          value={state.kind}
          clearHref={maintenanceHref(state, { kind: "" })}
          options={REPAIR_KINDS.map((k) => ({ value: k.value, label: k.label, href: maintenanceHref(state, { kind: k.value }) }))}
        />
        <ChoiceFilter
          label="Urgency"
          value={state.urgency}
          clearHref={maintenanceHref(state, { urgency: "" })}
          options={REPAIR_URGENCIES.map((k) => ({ value: k.value, label: k.label, href: maintenanceHref(state, { urgency: k.value }) }))}
        />
        {state.q ? (
          <span className={FILTER_CHIP}>
            <span>
              Search: <b className="font-semibold">{state.q}</b>
            </span>
            <Link href={maintenanceHref(state, { q: "" })} scroll={false} aria-label="Clear search" className="inline-flex rounded-small text-muted hover:text-text">
              <Icon name="x" className="size-3" />
            </Link>
          </span>
        ) : null}
        {filtering ? (
          <Link href={clear} scroll={false} className="rounded-small px-1 text-muted underline hover:text-text">
            Clear all
          </Link>
        ) : null}
        <span className="num ml-auto text-text2">{maintenanceTotalsText(totals)}</span>
        {data.total > 0 ? (
          <a href={maintenanceExportHref(state)} download className="rounded-small px-1 text-muted hover:text-text">
            Export
          </a>
        ) : null}
        {canEdit ? (
          <Link href={maintenanceHref(state, {}, { new: true })} scroll={false} className={buttonClass("primary", "sm")}>
            Report a problem
          </Link>
        ) : null}
      </div>
      {body}
      <div className="num flex items-center gap-5 border-t border-line px-[18px] py-2 text-muted">
        <nav aria-label="Pages" className="ml-auto flex items-center gap-3">
          <span>
            Page {Math.min(state.page, pageCount)} of {pageCount}
          </span>
          {state.page > 1 ? (
            <Link href={maintenanceHref(state, { page: Math.min(state.page - 1, pageCount) })} rel="prev" className={PAGER_LINK}>
              <Icon name="chevron-left" />
              Previous
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              <Icon name="chevron-left" />
              Previous
            </span>
          )}
          {state.page < pageCount ? (
            <Link href={maintenanceHref(state, { page: state.page + 1 })} rel="next" className={PAGER_LINK}>
              Next
              <Icon name="chevron-right" />
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              Next
              <Icon name="chevron-right" />
            </span>
          )}
        </nav>
      </div>
    </div>
  );
}
