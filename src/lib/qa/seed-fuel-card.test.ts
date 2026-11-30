// The demo fuel card report (scripts/seed-data/fuel-card.ts, migration 0043)
// passes the upload's own parser with nothing skipped, keeps its days on or
// before today, names trucks of the demo room except exactly one line
// (unit 2999, left open for the import page), and includes a ULSD and a DEFD
// line of the same invoice.
import { DEMO_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { FUEL_CARD_SEED_UNMATCHED, fuelCardSeedReport } from "../../../scripts/seed-data/fuel-card";
import { matchTrucks, parseFleetOneReport } from "@/lib/expenses/fuel-card";
import { parseCsv } from "@/lib/imports/csv";

const today = "2026-11-18";

describe("demo fuel card report", () => {
  const parsed = parseFleetOneReport(parseCsv(fuelCardSeedReport(today), ","), today);

  it("parses with nothing skipped and no day after today", () => {
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.lines.length).toBeGreaterThanOrEqual(4);
    expect(parsed.lines.every((l) => l.occurred_on <= today)).toBe(true);
  });

  it("matches the demo trucks except one line of unit 2999", () => {
    if (!parsed.ok) throw new Error(parsed.error);
    const trucks = DEMO_MASTER_DATA.trucks.map((t, i) => ({ id: `t${i}`, unit_number: t.unit_number }));
    expect(trucks.some((t) => t.unit_number === FUEL_CARD_SEED_UNMATCHED)).toBe(false);
    const open = matchTrucks(parsed.lines, trucks).filter((l) => l.truck_id === null);
    expect(open.map((l) => l.unit_label)).toEqual([FUEL_CARD_SEED_UNMATCHED]);
  });

  it("has a ULSD and a DEFD line of the same invoice, and one line with a fee", () => {
    if (!parsed.ok) throw new Error(parsed.error);
    const refs = parsed.lines.map((l) => l.external_ref);
    const invoices = refs.filter((r) => r.endsWith(":DEFD")).map((r) => r.split(":")[0]);
    expect(invoices.some((i) => refs.includes(`${i}:ULSD`))).toBe(true);
    expect(parsed.lines.filter((l) => l.fee_cents > 0)).toHaveLength(1);
  });
});
