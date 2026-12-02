import { buildInvoiceSnapshot, type SnapshotInput } from "./snapshot";

const input = (over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  load: { load_number: "2611-00012", customer_ref: "PO-4471" },
  customer: { id: "c1", name: "Harbor Feed", address_line1: "1 Dock Rd", city: "Gary", state: "IN", zip: "46402", mc_number: "451230", billing_email: "ap@harbor.test", payment_terms_days: 45 },
  stops: [
    // Listed out of order on purpose: the sequence decides.
    { sequence: 3, stop_type: "delivery", arrived_at: "2026-11-12T15:00:00Z", appointment_start: "2026-11-12T14:00:00Z", city: "Omaha", state: "NE", timezone: "America/Chicago" },
    { sequence: 1, stop_type: "pickup", arrived_at: null, appointment_start: "2026-11-10T04:30:00Z", city: "Peoria", state: "IL", timezone: "America/Chicago" },
    { sequence: 2, stop_type: "pickup", arrived_at: "2026-11-10T20:00:00Z", appointment_start: "2026-11-10T19:00:00Z", city: "Joliet", state: "IL", timezone: "America/Chicago" },
    { sequence: 4, stop_type: "delivery", arrived_at: "2026-11-14T05:30:00Z", appointment_start: "2026-11-13T22:00:00Z", city: "Denver", state: "CO", timezone: "America/Denver" },
  ],
  charges: [
    { sequence: 2, kind: "fuel_surcharge", description: null, amount_cents: 41_250 },
    { sequence: 1, kind: "linehaul", description: "Flat rate", amount_cents: 250_000 },
    { sequence: 3, kind: "detention", description: "2 hours", amount_cents: 10_000 },
  ],
  issuedOn: "2026-11-15",
  roomDefaultTermsDays: 15,
  room: { name: "Demo Carrier", carrier_details: "Demo Carrier LLC\nMC 000000", remit_to: "Demo Carrier LLC\nPO Box 100", invoice_footer: "Thank you for your business." },
  ...over,
});

describe("invoice snapshot", () => {
  it("copies the customer, the load's number and reference, and the route's first pickup and last delivery", () => {
    const s = buildInvoiceSnapshot(input());
    expect(s).toMatchObject({
      customer_id: "c1",
      customer_name: "Harbor Feed",
      customer_address_line1: "1 Dock Rd",
      customer_city: "Gary",
      customer_state: "IN",
      customer_zip: "46402",
      customer_mc_number: "451230",
      customer_billing_email: "ap@harbor.test",
      load_number: "2611-00012",
      customer_ref: "PO-4471",
      pickup_city: "Peoria",
      pickup_state: "IL",
      // No arrival: the appointment's day in the place's zone (04:30 UTC is the evening before in Chicago).
      pickup_on: "2026-11-09",
      delivery_city: "Denver",
      delivery_state: "CO",
      // The arrival's day in Denver (05:30 UTC is 22:30 the day before).
      delivery_on: "2026-11-13",
    });
  });
  it("lines in the charges' order, numbered 1..n, and their total in cents", () => {
    const s = buildInvoiceSnapshot(input());
    expect(s.lines).toEqual([
      { sequence: 1, kind: "linehaul", description: "Flat rate", amount_cents: 250_000 },
      { sequence: 2, kind: "fuel_surcharge", description: null, amount_cents: 41_250 },
      { sequence: 3, kind: "detention", description: "2 hours", amount_cents: 10_000 },
    ]);
    expect(s.total_cents).toBe(301_250);
  });
  it("terms and due date: the customer's terms, else the room's default, else 30", () => {
    expect(buildInvoiceSnapshot(input())).toMatchObject({ payment_terms_days: 45, issued_on: "2026-11-15", due_on: "2026-12-30" });
    const noTerms = input();
    noTerms.customer.payment_terms_days = null;
    expect(buildInvoiceSnapshot(noTerms)).toMatchObject({ payment_terms_days: 15, due_on: "2026-11-30" });
    expect(buildInvoiceSnapshot({ ...noTerms, roomDefaultTermsDays: null })).toMatchObject({ payment_terms_days: 30, due_on: "2026-12-15" });
  });
  it("copies the room's name, carrier details, Remit to and footer as they stand at issue", () => {
    const i = input();
    const s = buildInvoiceSnapshot(i);
    expect(s).toMatchObject({ carrier_name: "Demo Carrier", carrier_details: "Demo Carrier LLC\nMC 000000", remit_to: "Demo Carrier LLC\nPO Box 100", invoice_footer: "Thank you for your business." });
    // Editing the settings afterwards leaves the issued snapshot as it was.
    i.room.remit_to = "New Factor LLC\nPO Box 9";
    i.room.invoice_footer = null;
    expect(s.remit_to).toBe("Demo Carrier LLC\nPO Box 100");
    expect(s.invoice_footer).toBe("Thank you for your business.");
  });
  it("without settings the printed lines are empty and the room's name stays", () => {
    const s = buildInvoiceSnapshot(input({ room: { name: "Demo Carrier", carrier_details: null, remit_to: null, invoice_footer: null }, roomDefaultTermsDays: null }));
    expect(s).toMatchObject({ carrier_name: "Demo Carrier", carrier_details: null, remit_to: null, invoice_footer: null });
  });
  it("a load without stops or charges gives an empty route and a zero total (invoice_create refuses no_charges)", () => {
    const s = buildInvoiceSnapshot(input({ stops: [], charges: [] }));
    expect(s).toMatchObject({ pickup_city: null, pickup_on: null, delivery_city: null, delivery_on: null, total_cents: 0, lines: [] });
  });
});

describe("a TONU invoice", () => {
  it("keeps only the TONU lines, numbered from 1", () => {
    const s = buildInvoiceSnapshot(
      input({
        tonu: true,
        charges: [
          { sequence: 1, kind: "linehaul", description: "Flat rate", amount_cents: 250_000 },
          { sequence: 2, kind: "tonu", description: "Truck not used", amount_cents: 15_000 },
        ],
      }),
    );
    expect(s.lines).toEqual([{ sequence: 1, kind: "tonu", description: "Truck not used", amount_cents: 15_000 }]);
    expect(s.total_cents).toBe(15_000);
  });
});
