// The demo repair orders (scripts/seed-data/maintenance.ts, Phase 8) go
// through the same form validation as the screens, name units of their room,
// cover every state, and carry a history the state rule can walk: each step
// of seedHistory is a step advance, stepBack or cancel would take, in time
// order and never in the future.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { DEMO_REPAIRS, OTHER_ROOM_REPAIRS, type SeedRepair } from "../../../scripts/seed-data/maintenance";
import { seedHistory } from "../../../scripts/seed-steps/maintenance";
import { centsToDecimal } from "@/lib/accounting/csv";
import { addDays } from "@/lib/accounting/dates";
import { parseRepairFields } from "@/lib/maintenance/form";
import { isOpenRepair, nextStep, previousStatus } from "@/lib/maintenance/status-machine";

const today = "2026-11-15";
const ROOMS: [string, readonly SeedRepair[], SeedMasterData][] = [
  ["demo", DEMO_REPAIRS, DEMO_MASTER_DATA],
  ["other", OTHER_ROOM_REPAIRS, OTHER_ROOM_MASTER_DATA],
];
const day = (n: number | null) => (n === null ? "" : addDays(today, -n));
const money = (c: number | null) => (c === null ? "" : centsToDecimal(c));

describe("demo repair orders", () => {
  it("cover every state in Demo Carrier, and the other room has its own", () => {
    expect(new Set(DEMO_REPAIRS.map((r) => r.status))).toEqual(new Set(["reported", "scheduled", "in_service", "completed", "cancelled"]));
    expect(OTHER_ROOM_REPAIRS.length).toBeGreaterThan(0);
  });

  it.each(ROOMS)("pass the screens' validation and name units of their room (%s)", (_room, repairs, data) => {
    for (const x of repairs) {
      const units = x.unit.type === "truck" ? data.trucks : data.trailers;
      expect(units.some((u) => u.unit_number === x.unit.number)).toBe(true);
      const r = parseRepairFields(
        {
          problem: x.problem, kind: x.kind, urgency: x.urgency, reported_by: x.reportedBy ?? "", reported_on: day(x.reportedDaysAgo), vendor: x.vendor ?? "",
          scheduled_on: day(x.scheduledDaysAgo), odometer_mi: x.odometerMi === null ? "" : String(x.odometerMi), parts: money(x.partsCents), labor: money(x.laborCents),
          vendor_invoice_number: x.vendorInvoice ?? "", notes: x.notes ?? "",
        },
        { unitType: x.unit.type, status: x.status, today },
      );
      expect(r.ok ? null : `${x.problem}: ${JSON.stringify(r.fieldErrors)}`).toBeNull();
      if (x.status === "completed") {
        expect(x.completedDaysAgo).not.toBeNull();
        expect(x.completedDaysAgo!).toBeLessThanOrEqual(x.reportedDaysAgo);
      } else expect(x.completedDaysAgo).toBeNull();
    }
  });

  it.each(ROOMS)("have a history the state rule walks, in time order, ending in their state (%s)", (_room, repairs) => {
    for (const x of repairs) {
      const h = seedHistory(x, today);
      expect(h[0]).toMatchObject({ from_status: null, to_status: "reported" });
      for (let i = 1; i < h.length; i++) {
        const { from_status: from, to_status: to } = h[i];
        expect(from).toBe(h[i - 1].to_status);
        const allowed = to === "cancelled" ? from !== "completed" : nextStep(from!)?.to === to || (previousStatus(from!) === to && h[i].note !== null);
        expect(allowed ? null : `${x.problem}: ${from} → ${to}`).toBeNull();
        expect(Date.parse(h[i].occurred_at)).toBeGreaterThan(Date.parse(h[i - 1].occurred_at));
      }
      expect(h[h.length - 1].to_status).toBe(x.status);
      expect(Date.parse(h[h.length - 1].occurred_at)).toBeLessThanOrEqual(Date.parse(`${today}T00:00:00Z`));
    }
  });

  it("keeps the loads' warnings to units no live demo load uses (truck 1041, trailer 27732)", () => {
    const open = DEMO_REPAIRS.filter((x) => isOpenRepair(x)).map((x) => `${x.unit.type} ${x.unit.number}`);
    expect(open.sort()).toEqual(["trailer 27732", "truck 1041"]);
  });
});
