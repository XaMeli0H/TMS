import "server-only";
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { OrgSessionContext } from "@/lib/auth/session";
import { todayIn } from "@/lib/format/datetime";
import { TAB_STATUSES } from "@/lib/maintenance/model";
import { evaluateRoom } from "@/lib/notifications/rules";
import { readRoomSnapshot } from "@/lib/notifications/snapshot";
import type { DriverBoardState } from "@/lib/planner/driver-status";
import { readAll, readPage } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { Can } from "./access";
import {
  ATTENTION_ROW_LIMIT,
  attentionNeeds,
  buildAttention,
  type AttentionGroup,
  type AttentionInput,
  type FreeDriverRow,
  type Listed,
  type OverdueInvoiceRow,
  type PapersRow,
  type StuckRepairRow,
} from "./attention";

// Reads of the home screen "What needs attention today". Every read names the
// session's active room; the modules' lists are read as the signed-in user
// (their views' gates and RLS apply) and only for a module the person may
// view; a list shows its first rows and its whole count. A failed read throws
// (the page's error boundary shows it): a group missing silently would read as
// "nothing to do".

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[home] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

type Db = Awaited<ReturnType<typeof createClient>>;

/** Loads ready to bill with every paper, the longest waiting first (the Papers complete tab). */
async function readPapers(db: Db, org: string): Promise<Listed<PapersRow>> {
  const r = await readPage(1, ATTENTION_ROW_LIMIT, (from, to) =>
    db
      .from("accounting_ready_list")
      .select("id, load_number, customer_name, total_cents", { count: "exact" })
      .eq("organization_id", org)
      .eq("documents_missing", "{}")
      .order("delivered_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (r.error) fail("papers complete read", r.error);
  return { total: r.total, rows: r.rows as PapersRow[] };
}

/** Issued invoices past their due day, the oldest first. */
async function readOverdue(
  db: Db,
  org: string,
  today: string,
): Promise<Listed<OverdueInvoiceRow>> {
  const r = await readPage(1, ATTENTION_ROW_LIMIT, (from, to) =>
    db
      .from("invoice_list")
      .select(
        "id, invoice_number, customer_name, total_cents, status, due_on",
        { count: "exact" },
      )
      .eq("organization_id", org)
      .eq("status", "issued")
      .lt("due_on", today)
      .order("due_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (r.error) fail("overdue invoices read", r.error);
  return { total: r.total, rows: r.rows as OverdueInvoiceRow[] };
}

/** Open repair orders that are urgent or were scheduled for a day already past; urgent first, then the oldest schedule. */
async function readStuckRepairs(
  db: Db,
  org: string,
  today: string,
): Promise<Listed<StuckRepairRow>> {
  const r = await readPage(1, ATTENTION_ROW_LIMIT, (from, to) =>
    db
      .from("repair_order_list")
      .select("id, ro_number, unit_number, problem, urgency, scheduled_on", {
        count: "exact",
      })
      .eq("organization_id", org)
      .in("status", TAB_STATUSES.open)
      .or(`urgency.eq.urgent,scheduled_on.lt.${today}`)
      .order("urgency_rank", { ascending: true })
      .order("scheduled_on", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (r.error) fail("stuck repairs read", r.error);
  return { total: r.total, rows: r.rows as StuckRepairRow[] };
}

/** The room's drivers and each one's state today (the Planner's own sources). */
async function readDrivers(
  db: Db,
  org: string,
): Promise<{ rows: FreeDriverRow[]; states: DriverBoardState[] }> {
  const [rows, states] = await Promise.all([
    readAll<FreeDriverRow>((from, to) =>
      db
        .from("planner_driver_list")
        .select("driver_id, driver_name, driver_status, truck_unit")
        .eq("organization_id", org)
        .order("driver_id")
        .range(from, to),
    ),
    readAll<DriverBoardState>((from, to) =>
      db
        .from("driver_board_state")
        .select(
          "driver_id, truck_id, truck_status, truck_in_repair, current_load_id, current_load_status, last_delivered_at, home_starts_on, home_ends_on, location_label, located_at",
        )
        .eq("organization_id", org)
        .order("driver_id")
        .range(from, to),
    ),
  ]).catch((e: unknown) =>
    fail("drivers read", {
      message: e instanceof Error ? e.message : String(e),
    }),
  );
  return { rows, states };
}

/**
 * The room as the notification rules see it, read with the signed-in person's
 * own client (owner decision 714): row security decides what the snapshot
 * holds, so a person without Loads gets no loads in it and one without Safety
 * no papers. Company files are left out, only the service key reads them.
 */
async function readRoomNotices(db: Db, org: string, now: Date) {
  const snapshot = await readRoomSnapshot(db, org, now, {
    companyFiles: false,
  });
  return { snapshot, notices: evaluateRoom(snapshot, now) };
}

/** The groups of the home screen for this session, read now. */
export async function getAttention(
  session: OrgSessionContext,
  now: Date = new Date(),
): Promise<AttentionGroup[]> {
  const org = session.organization.id;
  const can: Can = (m) => hasModuleAccess(session, m, "view");
  const needs = attentionNeeds(can);
  const tz = session.timezone;
  const today = todayIn(tz, now);
  const db = await createClient();
  const [room, papers, invoices, repairs, drivers] = await Promise.all([
    needs.snapshot
      ? readRoomNotices(db, org, now).catch((e: unknown) =>
          fail("room notices read", {
            message: e instanceof Error ? e.message : String(e),
          }),
        )
      : null,
    needs.accounting ? readPapers(db, org) : null,
    needs.accounting ? readOverdue(db, org, today) : null,
    needs.repairs ? readStuckRepairs(db, org, today) : null,
    needs.drivers ? readDrivers(db, org) : null,
  ]);
  const input: AttentionInput = {
    tz: room?.snapshot.tz ?? tz,
    now,
    today,
    loads: room?.snapshot.loads ?? null,
    notices: room?.notices ?? null,
    papers,
    invoices,
    repairs,
    drivers,
  };
  return buildAttention(input, can);
}
