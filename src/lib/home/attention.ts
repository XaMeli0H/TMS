// The home screen "What needs attention today" (colleague point 13, step one):
// ten groups, each a number and its first rows; a row opens the card behind it.
// A person sees the groups of the modules they may view, and a group with
// nothing in it is left out. Groups 1, 3, 4, 7 and 8 are the notices of
// src/lib/notifications/rules.ts (the same rules as "Needs attention", so the
// two never disagree); the others are read from the modules' own lists. Pure.
import { daysOverdue } from "@/lib/accounting/dates";
import { formatDate, formatDayTime } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import type { Notice, SnapLoad } from "@/lib/notifications/rules";
import {
  driverBoardStatus,
  locationText,
  type DriverBoardState,
} from "@/lib/planner/driver-status";
import type { InvoiceStatus, RepairUrgency } from "@/types/database";
import type { Can } from "./access";

export const ATTENTION_KEYS = [
  "late_risk",
  "pickup_unassigned",
  "rate_con_missing",
  "pod_missing",
  "papers_complete",
  "invoices_overdue",
  "charges_waiting",
  "expiring",
  "repairs_stuck",
  "drivers_free",
] as const;
export type AttentionKey = (typeof ATTENTION_KEYS)[number];

/** Rows a group shows; the rest are behind "Show all". */
export const ATTENTION_ROW_LIMIT = 5;
/** A first pickup this close without a driver or a truck is in group 2. */
export const PICKUP_SOON_H = 24;

const HOUR = 3_600_000;

export type AttentionRow = {
  id: string;
  title: string;
  detail: string;
  href: string;
};
export type AttentionGroup = {
  key: AttentionKey;
  title: string;
  /** How many there are in all; `rows` holds the first ATTENTION_ROW_LIMIT. */
  count: number;
  rows: AttentionRow[];
  /** The list the group comes from. */
  allHref: string;
  allLabel: string;
};

/**
 * What the page has to read for this person. The drivers' state has its load
 * columns empty without loads:view (driver_board_state), which would call every
 * driver free, so group 10 asks for both rights.
 */
export function attentionNeeds(can: Can): {
  snapshot: boolean;
  accounting: boolean;
  repairs: boolean;
  drivers: boolean;
} {
  return {
    snapshot: can("loads") || can("safety"),
    accounting: can("accounting"),
    repairs: can("maintenance"),
    drivers: can("dispatch") && can("loads"),
  };
}

/** A list read with its total: the first rows of a longer list. */
export type Listed<Row> = { total: number; rows: Row[] };

export type PapersRow = {
  id: string;
  load_number: string;
  customer_name: string;
  total_cents: number;
};
export type OverdueInvoiceRow = {
  id: string;
  invoice_number: string;
  customer_name: string;
  total_cents: number;
  status: InvoiceStatus;
  due_on: string;
};
export type StuckRepairRow = {
  id: string;
  ro_number: string;
  unit_number: string;
  problem: string;
  urgency: RepairUrgency;
  scheduled_on: string | null;
};
export type FreeDriverRow = {
  driver_id: string;
  driver_name: string;
  driver_status: string;
  truck_unit: string | null;
};

/** Everything the groups are built from; a part the person may not see is null. */
export type AttentionInput = {
  /** The room's zone and the moment of the read. */
  tz: string;
  now: Date;
  today: string;
  /** The room as the notice rules see it, and what they call for. */
  loads: readonly SnapLoad[] | null;
  notices: readonly Notice[] | null;
  papers: Listed<PapersRow> | null;
  invoices: Listed<OverdueInvoiceRow> | null;
  repairs: Listed<StuckRepairRow> | null;
  drivers: {
    rows: readonly FreeDriverRow[];
    states: readonly DriverBoardState[];
  } | null;
};

const join = (...parts: (string | null | undefined)[]) =>
  parts.filter((p) => p !== null && p !== undefined && p !== "").join(" · ");
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** One notice per condition (a pending charge is told to the dispatcher and to accounting), soonest first. */
function ofKind(notices: readonly Notice[], kind: Notice["kind"]): Notice[] {
  const seen = new Set<string>();
  return notices
    .filter(
      (n) =>
        n.kind === kind &&
        !seen.has(n.dedupeKey) &&
        seen.add(n.dedupeKey) !== undefined,
    )
    .sort(
      (a, b) =>
        Date.parse(a.dueAt) - Date.parse(b.dueAt) ||
        a.dedupeKey.localeCompare(b.dedupeKey),
    );
}

/** "Load 1042 · Dallas, TX · 2 h late" → the part after the load's number. */
const afterLoad = (body: string) => body.split(" · ").slice(1).join(" · ");

/** Group 2: open loads whose first pickup is within PICKUP_SOON_H (or already past) and not reached, with no driver or no truck. */
export function unassignedPickups(
  loads: readonly SnapLoad[],
  now: Date,
): {
  load: SnapLoad;
  at: string;
  missing: string;
  place: string;
  tz: string;
}[] {
  const limit = now.getTime() + PICKUP_SOON_H * HOUR;
  const out: {
    load: SnapLoad;
    at: string;
    missing: string;
    place: string;
    tz: string;
  }[] = [];
  for (const l of loads) {
    if (l.status === "cancelled" || l.status === "delivered") continue;
    if (l.driver_id !== null && l.truck_id !== null) continue;
    const pickup = l.stops.find((s) => s.type === "pickup");
    if (
      pickup === undefined ||
      pickup.arrived_at !== null ||
      pickup.appointment_start === null
    )
      continue;
    if (Date.parse(pickup.appointment_start) > limit) continue;
    const missing =
      l.driver_id === null && l.truck_id === null
        ? "No driver or truck"
        : l.driver_id === null
          ? "No driver"
          : "No truck";
    out.push({
      load: l,
      at: pickup.appointment_start,
      missing,
      place: [pickup.city, pickup.state].filter(Boolean).join(", "),
      tz: pickup.tz,
    });
  }
  return out.sort(
    (a, b) =>
      Date.parse(a.at) - Date.parse(b.at) ||
      a.load.number.localeCompare(b.load.number, "en", { numeric: true }),
  );
}

/** Group 10: active drivers whose state today is "available" (no load, not at home, truck in service), by name. */
export function freeDrivers(
  rows: readonly FreeDriverRow[],
  states: readonly DriverBoardState[],
  today: string,
  tz: string,
): { row: FreeDriverRow; state: DriverBoardState }[] {
  const byId = new Map(states.map((s) => [s.driver_id, s]));
  return rows
    .filter((r) => r.driver_status === "active")
    .map((row) => ({ row, state: byId.get(row.driver_id) }))
    .filter(
      (x): x is { row: FreeDriverRow; state: DriverBoardState } =>
        x.state !== undefined &&
        driverBoardStatus(x.state, today, tz) === "available",
    )
    .sort(
      (a, b) =>
        a.row.driver_name.localeCompare(b.row.driver_name, "en") ||
        a.row.driver_id.localeCompare(b.row.driver_id),
    );
}

const group = (
  key: AttentionKey,
  title: string,
  all: readonly AttentionRow[],
  allHref: string,
  allLabel: string,
  total = all.length,
): AttentionGroup => ({
  key,
  title,
  count: total,
  rows: all.slice(0, ATTENTION_ROW_LIMIT),
  allHref,
  allLabel,
});

/** The groups this person sees, in the screen's order; empty ones are left out. */
export function buildAttention(i: AttentionInput, can: Can): AttentionGroup[] {
  const out: AttentionGroup[] = [];
  const loads = new Map((i.loads ?? []).map((l) => [l.id, l]));
  // A load's card belongs to Loads; a person of Accounting alone goes to their own list.
  const loadHref = (id: string) =>
    can("loads") ? `/loads?id=${id}` : "/accounting";
  const loadRow = (n: Notice, detail: string): AttentionRow => ({
    id: n.dedupeKey,
    title: n.body.split(" · ")[0],
    detail,
    href: n.loadId ? loadHref(n.loadId) : n.href,
  });
  const day = (iso: string | null | undefined) =>
    iso ? formatDate(iso, i.tz) : "";

  // Without Dispatch the truck positions are not readable, and every rolling load would look late.
  if (i.notices !== null && can("loads") && can("dispatch")) {
    out.push(
      group(
        "late_risk",
        "Loads at risk of being late",
        ofKind(i.notices, "late_risk").map((n) =>
          loadRow(n, afterLoad(n.body)),
        ),
        "/loads",
        "Open loads",
      ),
    );
  }
  if (i.loads !== null && can("loads")) {
    const rows = unassignedPickups(i.loads, i.now).map((p): AttentionRow => ({
      id: p.load.id,
      title: `Load ${p.load.number}`,
      detail: join(p.missing, p.place, formatDayTime(p.at, p.tz, i.now)),
      href: `/loads?id=${p.load.id}`,
    }));
    out.push(
      group(
        "pickup_unassigned",
        "Pickup within 24 hours without a driver or truck",
        rows,
        "/loads",
        "Open loads",
      ),
    );
  }
  if (i.notices !== null && can("loads")) {
    const rows = ofKind(i.notices, "rate_con_missing").map((n) =>
      loadRow(
        n,
        n.loadId && loads.get(n.loadId)
          ? `Booked ${day(loads.get(n.loadId)?.booked_at)}`
          : "",
      ),
    );
    out.push(
      group(
        "rate_con_missing",
        "Rate confirmation missing",
        rows,
        "/loads",
        "Open loads",
      ),
    );
  }
  if (i.notices !== null && can("accounting") && can("loads")) {
    const rows = ofKind(i.notices, "pod_missing").map((n) =>
      loadRow(
        n,
        n.loadId && loads.get(n.loadId)?.delivered_at
          ? `Delivered ${day(loads.get(n.loadId)?.delivered_at)}`
          : "",
      ),
    );
    out.push(
      group(
        "pod_missing",
        "Delivered without a POD",
        rows,
        "/accounting",
        "Open accounting",
      ),
    );
  }
  if (i.papers !== null && can("accounting")) {
    const rows = i.papers.rows.map((r): AttentionRow => ({
      id: r.id,
      title: `Load ${r.load_number}`,
      detail: join(r.customer_name, formatCents(r.total_cents)),
      href: `/accounting?tab=papers&q=${encodeURIComponent(r.load_number)}`,
    }));
    out.push(
      group(
        "papers_complete",
        "Papers complete, not invoiced",
        rows,
        "/accounting?tab=papers",
        "Open papers complete",
        i.papers.total,
      ),
    );
  }
  if (i.invoices !== null && can("accounting")) {
    const rows = i.invoices.rows.map((r): AttentionRow => ({
      id: r.id,
      title: `Invoice ${r.invoice_number}`,
      detail: join(
        r.customer_name,
        formatCents(r.total_cents),
        `${days(daysOverdue(r, i.today))} overdue`,
      ),
      href: `/accounting?tab=billed&q=${encodeURIComponent(r.invoice_number)}`,
    }));
    out.push(
      group(
        "invoices_overdue",
        "Invoices overdue",
        rows,
        "/accounting?tab=billed",
        "Open billed",
        i.invoices.total,
      ),
    );
  }
  if (i.notices !== null && can("accounting") && can("loads")) {
    const rows = ofKind(i.notices, "pending_charge_waiting").map((n) =>
      loadRow(n, `Waiting since ${day(n.dueAt)}`),
    );
    out.push(
      group(
        "charges_waiting",
        "Pending charges waiting for a decision",
        rows,
        "/accounting",
        "Open accounting",
      ),
    );
  }
  if (i.notices !== null) {
    // A paper belongs to Safety, a company file to its folder's module, a load's permit to Loads.
    const rows = ofKind(i.notices, "file_expiring")
      .filter((n) => can(n.module))
      .map((n): AttentionRow => ({
        id: n.dedupeKey,
        title: n.title,
        detail: n.body,
        href: n.href,
      }));
    out.push(
      group(
        "expiring",
        "Documents expiring or expired",
        rows,
        can("safety") ? "/safety" : "/files",
        can("safety") ? "Open safety" : "Open files",
      ),
    );
  }
  if (i.repairs !== null && can("maintenance")) {
    const rows = i.repairs.rows.map((r): AttentionRow => ({
      id: r.id,
      title: join(r.ro_number, r.unit_number),
      detail: join(
        r.urgency === "urgent" ? "Urgent" : null,
        r.scheduled_on !== null && r.scheduled_on < i.today
          ? `Scheduled ${formatDate(r.scheduled_on)}`
          : null,
        r.problem,
      ),
      href: `/maintenance?id=${r.id}`,
    }));
    out.push(
      group(
        "repairs_stuck",
        "Repairs stuck",
        rows,
        "/maintenance",
        "Open maintenance",
        i.repairs.total,
      ),
    );
  }
  if (i.drivers !== null && can("dispatch") && can("loads")) {
    const rows = freeDrivers(
      i.drivers.rows,
      i.drivers.states,
      i.today,
      i.tz,
    ).map(({ row, state }): AttentionRow => ({
      id: row.driver_id,
      title: row.driver_name,
      detail: join(
        row.truck_unit ? `Truck ${row.truck_unit}` : "No truck",
        locationText(state, i.now, i.tz),
      ),
      href: can("drivers") ? `/drivers?id=${row.driver_id}` : "/planner",
    }));
    out.push(
      group(
        "drivers_free",
        "Drivers free without a load",
        rows,
        "/planner",
        "Open planner",
      ),
    );
  }
  return out.filter((g) => g.count > 0);
}
