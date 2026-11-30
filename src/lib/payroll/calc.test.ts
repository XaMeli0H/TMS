import { buildSettlement, escrowBalance, escrowContribution, escrowRefundRoom, itemAmount, loadLines, mileFigures, milesPay, percentOf, settlementTotals, type ItemInput, type LoadInput, type PayTermsInput } from "./calc";

const perMile: PayTermsInput = {
  pay_method: "per_mile",
  loaded_rate_mills: 620,
  empty_rate_mills: 300,
  pay_percent: null,
  percent_includes_fuel: false,
  detention_share_pct: 50,
  escrow_weekly_cents: 0,
  escrow_target_cents: null,
};
const percent: PayTermsInput = { ...perMile, pay_method: "percent", loaded_rate_mills: null, pay_percent: 27.5, empty_rate_mills: null, detention_share_pct: 0 };

const load = (x: Partial<LoadInput> = {}): LoadInput => ({
  id: "00000000-0000-4000-8000-000000000001",
  load_number: "2611-00010",
  delivered_at: "2026-11-12T18:00:00Z",
  loaded_mi: 412.3,
  empty_mi: 48,
  linehaul_cents: 260_000,
  fuel_surcharge_cents: 34_500,
  detention_cents: 22_500,
  ...x,
});
const item = (x: Partial<ItemInput> = {}): ItemInput => ({
  id: "10000000-0000-4000-8000-000000000001",
  kind: "advance",
  item_on: "2026-11-12",
  amount_cents: 20_000,
  created_at: "2026-11-12T15:00:00.123456+00:00",
  attached: false,
  ...x,
});

describe("one line, rounded to the cent half up", () => {
  it("fractional rates per mile in mills (owner decision 2026-11-17): round_half_up(tenths × mills / 100)", () => {
    expect(milesPay(100, 625)).toBe(6_250); // 100 mi × $0.625
    expect(milesPay(412.3, 625)).toBe(25_769); // 25,768.75 → up
    expect(milesPay(412.3, 645)).toBe(26_593); // 26,593.35
    expect(milesPay(1, 5)).toBe(1); // half a cent: up
    expect(milesPay(0.9, 5)).toBe(0); // 0.45 of a cent
    expect(milesPay(0.1, 5)).toBe(0); // 0.05 of a cent
    expect(milesPay(3, 5)).toBe(2); // 1.5 cents: up
    expect(milesPay(999_999_999.9, 10_000)).toBe(999_999_999_900); // a large mileage stays exact (below 2^53)
  });

  it("a whole-cent rate stored ×10 gives exactly the cents of the old rule, for every mileage tenth up to 10,000 mi", () => {
    const old = (miles: number, cents: number) => Math.floor((Math.round(miles * 10) * cents + 5) / 10);
    for (const cents of [1, 3, 30, 62, 64, 99, 1000]) {
      for (let t = 0; t <= 100_000; t += 7) expect(milesPay(t / 10, cents * 10)).toBe(old(t / 10, cents));
    }
  });

  it("miles × cents per mile: tenths of a mile, no float error", () => {
    expect(milesPay(412.3, 620)).toBe(25_563); // 25,562.6
    expect(milesPay(0.5, 10)).toBe(1); // 0.5 rounds up
    expect(milesPay(0.4, 10)).toBe(0);
    expect(milesPay(1.5, 10)).toBe(2);
    expect(milesPay(0.1, 30)).toBe(0); // 0.3
    expect(milesPay(0.2, 30)).toBe(1); // 0.6
    expect(milesPay(null, 620)).toBe(0);
    expect(milesPay(0, 620)).toBe(0);
    expect(milesPay(9_999.9, 10_000)).toBe(9_999_900);
  });

  it("a percent of a base: hundredths of a percent, half up", () => {
    expect(percentOf(260_000, 27.5)).toBe(71_500);
    expect(percentOf(333, 50)).toBe(167); // 166.5
    expect(percentOf(333, 33.33)).toBe(111); // 110.98…
    expect(percentOf(101, 0.5)).toBe(1); // 0.505
    expect(percentOf(99, 0.5)).toBe(0); // 0.495
    expect(percentOf(0, 27.5)).toBe(0);
    expect(percentOf(22_500, 100)).toBe(22_500);
    expect(percentOf(20_000_000_000, 99.99)).toBe(19_998_000_000);
  });

  it("an item's sign comes from its kind", () => {
    expect(itemAmount("advance", 500)).toBe(-500);
    expect(itemAmount("fine", 500)).toBe(-500);
    expect(itemAmount("deduction", 500)).toBe(-500);
    expect(itemAmount("reimbursement", 500)).toBe(500);
    expect(itemAmount("bonus", 500)).toBe(500);
    expect(itemAmount("escrow_refund", 500)).toBe(500);
  });
});

describe("a load's lines", () => {
  it("per mile: loaded miles × rate, empty miles × empty rate, the detention share", () => {
    expect(loadLines(perMile, load()).map((l) => [l.kind, l.quantity, l.rate_mills, l.pay_percent, l.base_cents, l.amount_cents])).toEqual([
      ["load_pay", 412.3, 620, null, null, 25_563],
      ["empty_miles", 48, 300, null, null, 1_440],
      ["detention", null, null, 50, 22_500, 11_250],
    ]);
  });

  it("percent: the linehaul only, or with the fuel surcharge when the flag says so", () => {
    expect(loadLines(percent, load())).toEqual([
      { kind: "load_pay", load_id: load().id, pay_item_id: null, quantity: 412.3, rate_mills: null, pay_percent: 27.5, base_cents: 260_000, amount_cents: 71_500 },
    ]);
    const withFuel = loadLines({ ...percent, percent_includes_fuel: true }, load());
    expect(withFuel[0]).toMatchObject({ base_cents: 294_500, amount_cents: 80_988 }); // 80,987.5
  });

  it("no empty line when empty miles are unpaid or the load has none; no detention line without a share or a charge", () => {
    expect(loadLines({ ...perMile, empty_rate_mills: null }, load()).map((l) => l.kind)).toEqual(["load_pay", "detention"]);
    expect(loadLines(perMile, load({ empty_mi: 0 })).map((l) => l.kind)).toEqual(["load_pay", "detention"]);
    expect(loadLines(perMile, load({ empty_mi: null })).map((l) => l.kind)).toEqual(["load_pay", "detention"]);
    expect(loadLines({ ...perMile, detention_share_pct: 0 }, load()).map((l) => l.kind)).toEqual(["load_pay", "empty_miles"]);
    expect(loadLines(perMile, load({ detention_cents: 0 })).map((l) => l.kind)).toEqual(["load_pay", "empty_miles"]);
  });

  it("a load without loaded miles still gets its line, at zero, so the missing miles show", () => {
    expect(loadLines(perMile, load({ loaded_mi: null, empty_mi: null, detention_cents: 0 }))).toEqual([
      { kind: "load_pay", load_id: load().id, pay_item_id: null, quantity: null, rate_mills: 620, pay_percent: null, base_cents: null, amount_cents: 0 },
    ]);
  });
});

describe("escrow", () => {
  it("the weekly amount without a target", () => {
    expect(escrowContribution({ escrow_weekly_cents: 5_000, escrow_target_cents: null }, 1_000_000)).toBe(5_000);
  });
  it("no more than what is missing to the target, none at or over it", () => {
    const t = { escrow_weekly_cents: 5_000, escrow_target_cents: 100_000 };
    expect(escrowContribution(t, 0)).toBe(5_000);
    expect(escrowContribution(t, 98_000)).toBe(2_000);
    expect(escrowContribution(t, 95_000)).toBe(5_000);
    expect(escrowContribution(t, 100_000)).toBe(0);
    expect(escrowContribution(t, 120_000)).toBe(0);
  });
  it("none without a weekly amount", () => {
    expect(escrowContribution({ escrow_weekly_cents: 0, escrow_target_cents: 100_000 }, 0)).toBe(0);
  });
  it("the balance: contributions held, less refunds, void settlements left out", () => {
    expect(
      escrowBalance([
        { kind: "escrow", amount_cents: -5_000, status: "paid" },
        { kind: "escrow", amount_cents: -5_000, status: "draft" },
        { kind: "escrow", amount_cents: -5_000, status: "void" },
        { kind: "escrow_refund", amount_cents: 2_000, status: "paid" },
        { kind: "advance", amount_cents: -9_999, status: "paid" },
      ]),
    ).toBe(8_000);
  });
});

describe("the settlement", () => {
  const terms: PayTermsInput = { ...perMile, escrow_weekly_cents: 5_000, escrow_target_cents: 100_000 };

  it("orders loads by delivery, then number, then id; then escrow; then items by day, entry, id", () => {
    const a = load({ id: "00000000-0000-4000-8000-00000000000a", load_number: "2611-00020", delivered_at: "2026-11-13T10:00:00Z", empty_mi: 0, detention_cents: 0 });
    const b = load({ id: "00000000-0000-4000-8000-00000000000b", load_number: "2611-00011", delivered_at: "2026-11-11T10:00:00Z", empty_mi: 0, detention_cents: 0 });
    const c = load({ id: "00000000-0000-4000-8000-00000000000c", load_number: "2611-00009", delivered_at: "2026-11-13T10:00:00Z", empty_mi: 0, detention_cents: 0 });
    const i1 = item({ id: "10000000-0000-4000-8000-000000000002", kind: "bonus", item_on: "2026-11-14" });
    const i2 = item({ id: "10000000-0000-4000-8000-000000000003", kind: "fine", item_on: "2026-11-11", created_at: "2026-11-11T09:00:00.000002+00:00" });
    const i3 = item({ id: "10000000-0000-4000-8000-000000000001", kind: "advance", item_on: "2026-11-11", created_at: "2026-11-11T09:00:00.000001+00:00" });
    const r = buildSettlement({ terms, loads: [a, b, c], items: [i1, i2, i3], escrowBalance: 98_000, payOn: "2026-11-20" });
    expect(r.lines.map((l) => l.load_id ?? l.pay_item_id ?? l.kind)).toEqual([b.id, c.id, a.id, "escrow", i3.id, i2.id, i1.id]);
    expect(r.lines.find((l) => l.kind === "escrow")).toMatchObject({ base_cents: 98_000, amount_cents: -2_000 });
  });

  it("takes waiting items dated on or before the pay day, and keeps the ones already on it whatever their day", () => {
    const items = [
      item({ id: "10000000-0000-4000-8000-000000000001", item_on: "2026-11-20" }),
      item({ id: "10000000-0000-4000-8000-000000000002", item_on: "2026-11-21" }),
      item({ id: "10000000-0000-4000-8000-000000000003", item_on: "2026-11-25", attached: true }),
    ];
    const r = buildSettlement({ terms: perMile, loads: [], items, escrowBalance: 0, payOn: "2026-11-20" });
    expect(r.lines.map((l) => l.pay_item_id)).toEqual(["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000003"]);
  });

  it("adds up gross, adjustments, earnings, deductions and net, and the week's figures", () => {
    const r = buildSettlement({
      terms,
      loads: [load(), load({ id: "00000000-0000-4000-8000-000000000002", load_number: "2611-00012", loaded_mi: 100.1, empty_mi: 10.2, detention_cents: 0, linehaul_cents: 90_000, fuel_surcharge_cents: 11_000 })],
      items: [item({ kind: "advance", amount_cents: 20_000 }), item({ id: "10000000-0000-4000-8000-000000000002", kind: "reimbursement", amount_cents: 8_500 })],
      escrowBalance: 0,
      payOn: "2026-11-20",
    });
    // load 1: 25,563 + 1,440 + 11,250; load 2: 6,206 (100.1 × 62 = 6,206.2) + 306 (10.2 × 30).
    const gross = 25_563 + 1_440 + 11_250 + 6_206 + 306;
    expect(r.totals).toEqual({ gross_cents: gross, adjustments_cents: -5_000 - 20_000 + 8_500, earnings_cents: gross + 8_500, deductions_cents: 25_000, net_cents: gross - 16_500 });
    expect(r.figures).toEqual({ loads_count: 2, loaded_mi: 512.4, empty_mi: 58.2, linehaul_cents: 350_000, fuel_surcharge_cents: 45_500, detention_cents: 22_500 });
  });

  it("an empty week with nothing waiting has no lines and zero totals", () => {
    const r = buildSettlement({ terms: perMile, loads: [], items: [], escrowBalance: 0, payOn: "2026-11-20" });
    expect(r.lines).toEqual([]);
    expect(r.totals).toEqual({ gross_cents: 0, adjustments_cents: 0, earnings_cents: 0, deductions_cents: 0, net_cents: 0 });
  });

  it("a net below zero is kept (an advance larger than the week's pay)", () => {
    expect(settlementTotals([{ kind: "load_pay", amount_cents: 10_000 }, { kind: "advance", amount_cents: -50_000 }])).toEqual({
      gross_cents: 10_000,
      adjustments_cents: -50_000,
      earnings_cents: 10_000,
      deductions_cents: 50_000,
      net_cents: -40_000,
    });
  });
});

describe("the screen's mile figures", () => {
  it("cents per mile over all miles, loaded and empty shares", () => {
    expect(mileFigures({ gross_cents: 100_000, loaded_mi: 900, empty_mi: 100 })).toEqual({ centsPerMile: 100, loadedPct: 90, emptyPct: 10 });
    expect(mileFigures({ gross_cents: 71_500, loaded_mi: 412.3, empty_mi: 48 })).toEqual({ centsPerMile: 155, loadedPct: 89.6, emptyPct: 10.4 });
    expect(mileFigures({ gross_cents: 5_000, loaded_mi: 0, empty_mi: 0 })).toEqual({ centsPerMile: null, loadedPct: null, emptyPct: null });
  });
});

describe("escrowRefundRoom (QA MON-2)", () => {
  it("is the balance less the refunds already waiting, never below zero", () => {
    expect(escrowRefundRoom(12_000, 0)).toBe(12_000);
    expect(escrowRefundRoom(12_000, 7_000)).toBe(5_000);
    expect(escrowRefundRoom(0, 0)).toBe(0);
    expect(escrowRefundRoom(1_000, 4_000)).toBe(0);
    expect(escrowRefundRoom(-500, 0)).toBe(0);
  });
});

describe("a team load (0042, decision 265: each driver at their own terms for all the miles)", () => {
  const team = load({ loaded_mi: 500, empty_mi: 50, linehaul_cents: 300000, fuel_surcharge_cents: 0, detention_cents: 0 });
  const amounts = (t: PayTermsInput) => loadLines(t, team).map((l) => [l.kind, l.amount_cents]);

  it("pays driver A at 60¢/50¢ and driver B at 55¢/no empty pay, each for all 500 + 50 miles", () => {
    const a: PayTermsInput = { ...perMile, loaded_rate_mills: 600, empty_rate_mills: 500 };
    const b: PayTermsInput = { ...perMile, loaded_rate_mills: 550, empty_rate_mills: null };
    expect(amounts(a)).toEqual([["load_pay", 30000], ["empty_miles", 2500]]);
    expect(amounts(b)).toEqual([["load_pay", 27500]]);
    expect(loadLines(a, team).reduce((s, l) => s + l.amount_cents, 0)).toBe(32500);
  });

  it("pays a percent driver on the whole revenue, not a share of it", () => {
    expect(amounts({ ...percent, pay_percent: 25 })).toEqual([["load_pay", 75000]]);
  });
});
