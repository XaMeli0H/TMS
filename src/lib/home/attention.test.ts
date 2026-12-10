import { describe, expect, it } from "vitest";
import type { Notice, SnapLoad, SnapStop } from "@/lib/notifications/rules";
import type { DriverBoardState } from "@/lib/planner/driver-status";
import type { ModuleKey } from "@/lib/rights/modules";
import { ATTENTION_MODULES, hasAttention } from "./access";
import {
  ATTENTION_ROW_LIMIT,
  attentionNeeds,
  buildAttention,
  freeDrivers,
  unassignedPickups,
  type AttentionInput,
} from "./attention";

const NOW = new Date("2026-12-10T15:00:00Z"); // 9:00 AM in Chicago
const TZ = "America/Chicago";
const HOUR = 3_600_000;
const at = (hours: number) =>
  new Date(NOW.getTime() + hours * HOUR).toISOString();

const stopOf = (o: Partial<SnapStop> = {}): SnapStop => ({
  id: "s1",
  type: "pickup",
  appointment_start: at(5),
  appointment_end: null,
  fcfs: false,
  arrived_at: null,
  tz: TZ,
  city: "Dallas",
  state: "TX",
  lat: null,
  lng: null,
  ...o,
});
const loadOf = (o: Partial<SnapLoad> = {}): SnapLoad => ({
  id: "L1",
  number: "1042",
  status: "booked",
  billing_status: "not_ready",
  dispatcher_member_id: null,
  driver_id: null,
  truck_id: null,
  booked_at: at(-30),
  delivered_at: null,
  stops: [stopOf()],
  documents: [],
  position: null,
  etas: {},
  ...o,
});
const notice = (o: Partial<Notice> = {}): Notice => ({
  kind: "late_risk",
  module: "loads",
  audience: "dispatcher",
  dispatcherMemberId: null,
  entityType: "load",
  entityId: "L1",
  loadId: "L1",
  title: "Late risk",
  body: "Load 1042 · Dallas, TX · 2 h late",
  href: "/loads?id=L1",
  dedupeKey: "late:s1",
  dueAt: at(1),
  ...o,
});
const stateOf = (o: Partial<DriverBoardState> = {}): DriverBoardState => ({
  driver_id: "d1",
  truck_id: "t1",
  truck_status: "active",
  truck_in_repair: false,
  current_load_id: null,
  current_load_status: null,
  last_delivered_at: null,
  home_starts_on: null,
  home_ends_on: null,
  location_label: "Joliet, IL",
  located_at: at(-3),
  ...o,
});
const input = (o: Partial<AttentionInput> = {}): AttentionInput => ({
  tz: TZ,
  now: NOW,
  today: "2026-12-10",
  loads: [],
  notices: [],
  papers: null,
  invoices: null,
  repairs: null,
  drivers: null,
  ...o,
});
const all = () => true;
const only =
  (...modules: ModuleKey[]) =>
  (m: ModuleKey) =>
    modules.includes(m);

describe("who gets the home screen", () => {
  it("is anyone of Loads, Accounting, Safety or Maintenance", () => {
    for (const m of ATTENTION_MODULES) expect(hasAttention(only(m))).toBe(true);
    expect(hasAttention(only("dispatch", "drivers", "trucks", "admin"))).toBe(
      false,
    );
  });

  it("reads only what the person may see", () => {
    // The loads' rows are closed to a person without Loads, so there is nothing to read for them.
    expect(attentionNeeds(only("accounting"))).toEqual({
      snapshot: false,
      accounting: true,
      repairs: false,
      drivers: false,
    });
    expect(attentionNeeds(only("maintenance"))).toEqual({
      snapshot: false,
      accounting: false,
      repairs: true,
      drivers: false,
    });
    // The drivers' state hides its loads without loads:view, so dispatch alone is not enough.
    expect(attentionNeeds(only("dispatch")).drivers).toBe(false);
    expect(attentionNeeds(only("dispatch", "loads")).drivers).toBe(true);
  });
});

describe("pickup without a driver or truck", () => {
  it("takes a first pickup within 24 hours and leaves one at 25 hours", () => {
    expect(
      unassignedPickups(
        [loadOf({ stops: [stopOf({ appointment_start: at(23.9) })] })],
        NOW,
      ),
    ).toHaveLength(1);
    expect(
      unassignedPickups(
        [loadOf({ stops: [stopOf({ appointment_start: at(25) })] })],
        NOW,
      ),
    ).toHaveLength(0);
  });

  it("keeps a pickup already past that nobody reached", () => {
    expect(
      unassignedPickups(
        [loadOf({ stops: [stopOf({ appointment_start: at(-2) })] })],
        NOW,
      ),
    ).toHaveLength(1);
  });

  it("says what is missing", () => {
    const missing = (o: Partial<SnapLoad>) =>
      unassignedPickups([loadOf(o)], NOW).map((p) => p.missing);
    expect(missing({})).toEqual(["No driver or truck"]);
    expect(missing({ truck_id: "t1" })).toEqual(["No driver"]);
    expect(missing({ driver_id: "d1" })).toEqual(["No truck"]);
    expect(missing({ driver_id: "d1", truck_id: "t1" })).toEqual([]);
  });

  it("leaves out cancelled and delivered loads, a pickup reached and a pickup without a time", () => {
    expect(
      unassignedPickups(
        [loadOf({ status: "cancelled" }), loadOf({ status: "delivered" })],
        NOW,
      ),
    ).toEqual([]);
    expect(
      unassignedPickups(
        [loadOf({ stops: [stopOf({ arrived_at: at(-1) })] })],
        NOW,
      ),
    ).toEqual([]);
    expect(
      unassignedPickups(
        [loadOf({ stops: [stopOf({ appointment_start: null })] })],
        NOW,
      ),
    ).toEqual([]);
  });

  it("looks at the first pickup only and lists the soonest first", () => {
    const later = loadOf({
      id: "L2",
      number: "1043",
      stops: [stopOf({ appointment_start: at(8) })],
    });
    const sooner = loadOf({
      id: "L3",
      number: "1044",
      stops: [stopOf({ appointment_start: at(2) })],
    });
    const second = loadOf({
      id: "L4",
      number: "1045",
      stops: [
        stopOf({ arrived_at: at(-5) }),
        stopOf({ id: "s2", appointment_start: at(3) }),
      ],
    });
    expect(
      unassignedPickups([later, sooner, second], NOW).map((p) => p.load.number),
    ).toEqual(["1044", "1043"]);
  });
});

describe("free drivers", () => {
  const row = (id: string, name: string, status = "active") => ({
    driver_id: id,
    driver_name: name,
    driver_status: status,
    truck_unit: "101",
  });

  it("lists active drivers whose state is available, by name", () => {
    const rows = [
      row("d2", "Zoe Hart"),
      row("d1", "Abe Cole"),
      row("d3", "Old Timer", "terminated"),
      row("d4", "No State"),
    ];
    const states = [
      stateOf({ driver_id: "d1" }),
      stateOf({ driver_id: "d2" }),
      stateOf({ driver_id: "d3" }),
    ];
    expect(
      freeDrivers(rows, states, "2026-12-10", TZ).map((x) => x.row.driver_name),
    ).toEqual(["Abe Cole", "Zoe Hart"]);
  });

  it("leaves out a driver on a load, at home, with the truck in repair or delivered today", () => {
    const states = [
      stateOf({
        driver_id: "d1",
        current_load_id: "L1",
        current_load_status: "assigned",
      }),
      stateOf({
        driver_id: "d2",
        home_starts_on: "2026-12-09",
        home_ends_on: "2026-12-11",
      }),
      stateOf({ driver_id: "d3", truck_in_repair: true }),
      stateOf({ driver_id: "d4", last_delivered_at: at(-1) }),
    ];
    expect(
      freeDrivers(
        ["d1", "d2", "d3", "d4"].map((id) => row(id, id)),
        states,
        "2026-12-10",
        TZ,
      ),
    ).toEqual([]);
  });
});

describe("the groups", () => {
  it("shows nothing when nothing needs attention", () => {
    expect(
      buildAttention(
        input({
          papers: { total: 0, rows: [] },
          invoices: { total: 0, rows: [] },
          repairs: { total: 0, rows: [] },
          drivers: { rows: [], states: [] },
        }),
        all,
      ),
    ).toEqual([]);
  });

  it("keeps the screen's order and leaves empty groups out", () => {
    const g = buildAttention(
      input({
        loads: [loadOf()],
        notices: [
          notice({
            kind: "pod_missing",
            module: "accounting",
            audience: "module",
            dedupeKey: "pod:L1",
            body: "Load 1042",
          }),
          notice(),
        ],
        repairs: {
          total: 1,
          rows: [
            {
              id: "r1",
              ro_number: "RO-2612-0001",
              unit_number: "101",
              problem: "Brakes",
              urgency: "urgent",
              scheduled_on: null,
            },
          ],
        },
      }),
      all,
    );
    expect(g.map((x) => x.key)).toEqual([
      "late_risk",
      "pickup_unassigned",
      "pod_missing",
      "repairs_stuck",
    ]);
  });

  it("writes a load's row from its notice and opens the load", () => {
    const [g] = buildAttention(input({ notices: [notice()] }), all);
    expect(g).toMatchObject({
      key: "late_risk",
      count: 1,
      rows: [
        {
          title: "Load 1042",
          detail: "Dallas, TX · 2 h late",
          href: "/loads?id=L1",
        },
      ],
    });
  });

  it("writes the pickup row with what is missing, the place and the time in the place's zone", () => {
    const [g] = buildAttention(
      input({ loads: [loadOf({ truck_id: "t1" })] }),
      all,
    );
    expect(g.rows[0]).toEqual({
      id: "L1",
      title: "Load 1042",
      detail: "No driver · Dallas, TX · Thu 12/10 2:00 PM",
      href: "/loads?id=L1",
    });
  });

  it("counts a pending charge once though it is told to the dispatcher and to accounting", () => {
    const n = {
      kind: "pending_charge_waiting" as const,
      dedupeKey: "charge_wait:c1",
      body: "Load 1042",
      dueAt: "2026-12-08T18:00:00Z",
    };
    const g = buildAttention(
      input({
        notices: [
          notice(n),
          notice({ ...n, module: "accounting", audience: "module" }),
        ],
      }),
      all,
    );
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({
      key: "charges_waiting",
      count: 1,
      rows: [{ title: "Load 1042", detail: "Waiting since Dec 8, 2026" }],
    });
  });

  it("shows the first rows and the whole count", () => {
    const notices = Array.from({ length: ATTENTION_ROW_LIMIT + 3 }, (_, n) =>
      notice({
        kind: "rate_con_missing",
        dedupeKey: `ratecon:L${n}`,
        loadId: `L${n}`,
        body: `Load ${2000 + n}`,
        dueAt: at(-n),
      }),
    );
    const [g] = buildAttention(input({ notices }), all);
    expect(g.count).toBe(ATTENTION_ROW_LIMIT + 3);
    expect(g.rows).toHaveLength(ATTENTION_ROW_LIMIT);
    // The longest wait first.
    expect(g.rows[0].title).toBe(`Load ${2000 + ATTENTION_ROW_LIMIT + 2}`);
  });

  it("takes the count of a read list from the list, not from the rows on screen", () => {
    const rows = [
      {
        id: "i1",
        invoice_number: "INV-1001",
        customer_name: "Acme Foods",
        total_cents: 250_000,
        status: "issued" as const,
        due_on: "2026-12-07",
      },
    ];
    const [g] = buildAttention(input({ invoices: { total: 12, rows } }), all);
    expect(g).toMatchObject({
      key: "invoices_overdue",
      count: 12,
      allHref: "/accounting?tab=billed",
    });
    expect(g.rows[0]).toEqual({
      id: "i1",
      title: "Invoice INV-1001",
      detail: "Acme Foods · $2,500.00 · 3 days overdue",
      href: "/accounting?tab=billed&q=INV-1001",
    });
  });

  it("writes the papers complete, repair and driver rows", () => {
    const g = buildAttention(
      input({
        papers: {
          total: 1,
          rows: [
            {
              id: "L9",
              load_number: "1099",
              customer_name: "Acme Foods",
              total_cents: 180_000,
            },
          ],
        },
        repairs: {
          total: 1,
          rows: [
            {
              id: "r1",
              ro_number: "RO-2612-0001",
              unit_number: "101",
              problem: "Brakes grinding",
              urgency: "urgent",
              scheduled_on: "2026-12-08",
            },
          ],
        },
        drivers: {
          rows: [
            {
              driver_id: "d1",
              driver_name: "Abe Cole",
              driver_status: "active",
              truck_unit: "101",
            },
          ],
          states: [stateOf()],
        },
      }),
      all,
    );
    expect(g.map((x) => x.rows[0])).toEqual([
      {
        id: "L9",
        title: "Load 1099",
        detail: "Acme Foods · $1,800.00",
        href: "/accounting?tab=papers&q=1099",
      },
      {
        id: "r1",
        title: "RO-2612-0001 · 101",
        detail: "Urgent · Scheduled Dec 8, 2026 · Brakes grinding",
        href: "/maintenance?id=r1",
      },
      {
        id: "d1",
        title: "Abe Cole",
        detail: "Truck 101 · Joliet, IL · 3 h",
        href: "/drivers?id=d1",
      },
    ]);
  });
});

describe("each person sees their own groups", () => {
  const everything = input({
    loads: [loadOf()],
    notices: [
      notice(),
      notice({
        kind: "rate_con_missing",
        dedupeKey: "ratecon:L1",
        body: "Load 1042",
      }),
      notice({
        kind: "pod_missing",
        module: "accounting",
        audience: "module",
        dedupeKey: "pod:L1",
        body: "Load 1042",
      }),
      notice({
        kind: "pending_charge_waiting",
        module: "accounting",
        audience: "module",
        dedupeKey: "charge_wait:c1",
        body: "Load 1042",
      }),
      notice({
        kind: "file_expiring",
        module: "safety",
        audience: "module",
        loadId: null,
        entityType: "driver",
        title: "CDL expires in 5 days",
        body: "Expires Dec 15, 2026",
        href: "/drivers?id=d1",
        dedupeKey: "expiry:cdl:d1",
      }),
      notice({
        kind: "file_expiring",
        module: "accounting",
        audience: "module",
        loadId: null,
        entityType: "company_file",
        title: "IFTA file expired",
        body: "Expires Dec 1, 2026",
        href: "/files?folder=ifta",
        dedupeKey: "expiry:file:f1",
      }),
    ],
    papers: {
      total: 1,
      rows: [
        {
          id: "L9",
          load_number: "1099",
          customer_name: "Acme Foods",
          total_cents: 180_000,
        },
      ],
    },
    invoices: {
      total: 1,
      rows: [
        {
          id: "i1",
          invoice_number: "INV-1001",
          customer_name: "Acme Foods",
          total_cents: 250_000,
          status: "issued",
          due_on: "2026-12-07",
        },
      ],
    },
    repairs: {
      total: 1,
      rows: [
        {
          id: "r1",
          ro_number: "RO-2612-0001",
          unit_number: "101",
          problem: "Brakes",
          urgency: "urgent",
          scheduled_on: null,
        },
      ],
    },
    drivers: {
      rows: [
        {
          driver_id: "d1",
          driver_name: "Abe Cole",
          driver_status: "active",
          truck_unit: null,
        },
      ],
      states: [stateOf()],
    },
  });
  const keys = (...modules: ModuleKey[]) =>
    buildAttention(everything, only(...modules)).map((g) => g.key);

  it("the owner sees all ten", () => {
    expect(buildAttention(everything, all).map((g) => g.key)).toEqual([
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
    ]);
  });

  it("accounting alone sees papers and invoices; the groups built from loads need Loads too (owner decision 714)", () => {
    expect(keys("accounting", "loads")).toEqual([
      "pickup_unassigned",
      "rate_con_missing",
      "pod_missing",
      "papers_complete",
      "invoices_overdue",
      "charges_waiting",
      "expiring",
    ]);
    const g = buildAttention(everything, only("accounting"));
    expect(g.map((x) => x.key)).toEqual([
      "papers_complete",
      "invoices_overdue",
      "expiring",
    ]);
    expect(g.at(-1)).toMatchObject({
      count: 1,
      rows: [{ title: "IFTA file expired" }],
      allHref: "/files",
    });
  });

  it("loads, safety, maintenance and dispatch each see theirs", () => {
    // Late risk is judged by the truck's position, which only Dispatch may read.
    expect(keys("loads")).toEqual(["pickup_unassigned", "rate_con_missing"]);
    expect(keys("loads", "dispatch")).toContain("late_risk");
    expect(keys("safety")).toEqual(["expiring"]);
    expect(keys("maintenance")).toEqual(["repairs_stuck"]);
    expect(keys("dispatch")).toEqual([]);
    expect(keys("dispatch", "loads")).toContain("drivers_free");
  });

  it("opens the planner for a free driver when the person may not open drivers", () => {
    const g = buildAttention(everything, only("dispatch", "loads")).find(
      (x) => x.key === "drivers_free",
    );
    expect(g?.rows[0]).toMatchObject({
      detail: "No truck · Joliet, IL · 3 h",
      href: "/planner",
    });
  });
});
