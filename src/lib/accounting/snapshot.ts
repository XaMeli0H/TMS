// What an invoice says (Phase 5): built from a load with its charges and
// stops, the customer as it stands, the invoice date, the room's default
// terms and the room's printed lines (name, carrier details, Remit to,
// footer) as they stand. invoice_create (migration 0010) builds the same in the database;
// scripts/qa-loads-parity.ts compares the two. Pure.
import type { ChargeKind, InvoiceSnapshotColumns, StopType } from "@/types/database";
import { dayIn, dueOn, paymentTermsDays } from "./dates";

export type SnapshotStop = {
  sequence: number;
  stop_type: StopType;
  arrived_at: string | null;
  appointment_start: string;
  city: string | null;
  state: string | null;
  /** The place's zone: the stop's day is read there. */
  timezone: string;
};

export type SnapshotCharge = { sequence: number; kind: ChargeKind; description: string | null; amount_cents: number };

export type SnapshotInput = {
  load: { load_number: string; customer_ref: string | null };
  customer: {
    id: string;
    name: string;
    address_line1: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    mc_number: string | null;
    billing_email: string | null;
    payment_terms_days: number | null;
  };
  stops: readonly SnapshotStop[];
  charges: readonly SnapshotCharge[];
  /** A cancelled load's TONU invoice (0047): only its TONU charges become lines. */
  tonu?: boolean;
  /** "YYYY-MM-DD", the invoice date. */
  issuedOn: string;
  /** accounting_settings.default_payment_terms_days, or null without settings. */
  roomDefaultTermsDays: number | null;
  /** The room's name and its accounting_settings printed lines (null without settings), copied onto the invoice. */
  room: { name: string; carrier_details: string | null; remit_to: string | null; invoice_footer: string | null };
};

export type InvoiceLineDraft = { sequence: number; kind: ChargeKind; description: string | null; amount_cents: number };

export type InvoiceSnapshot = InvoiceSnapshotColumns & { lines: InvoiceLineDraft[] };

/** The stop's day: its arrival, else its appointment, in its place's zone. */
const stopDay = (s: SnapshotStop): string => dayIn(s.arrived_at ?? s.appointment_start, s.timezone);

/**
 * The invoice's snapshot: the customer's name, address, MC number and billing
 * email; the load number and the customer's reference; the city, state and
 * day of the first pickup and of the last delivery (by sequence); one line per
 * charge in the charges' order, numbered 1..n; the total of the lines; the
 * terms (the customer's, else the room's default, else 30) and the due date;
 * the room's name, carrier details, Remit to and footer, so that editing the
 * settings later never changes an invoice already issued.
 */
export function buildInvoiceSnapshot(input: SnapshotInput): InvoiceSnapshot {
  const stops = [...input.stops].sort((a, b) => a.sequence - b.sequence);
  const pickup = stops.find((s) => s.stop_type === "pickup") ?? null;
  const delivery = [...stops].reverse().find((s) => s.stop_type === "delivery") ?? null;
  const lines = input.charges
    .filter((c) => !input.tonu || c.kind === "tonu")
    .sort((a, b) => a.sequence - b.sequence)
    .map((c, i) => ({ sequence: i + 1, kind: c.kind, description: c.description, amount_cents: c.amount_cents }));
  const terms = paymentTermsDays(input.customer.payment_terms_days, input.roomDefaultTermsDays);
  const c = input.customer;
  return {
    customer_id: c.id,
    customer_name: c.name,
    customer_address_line1: c.address_line1,
    customer_city: c.city,
    customer_state: c.state,
    customer_zip: c.zip,
    customer_mc_number: c.mc_number,
    customer_billing_email: c.billing_email,
    load_number: input.load.load_number,
    customer_ref: input.load.customer_ref,
    pickup_city: pickup?.city ?? null,
    pickup_state: pickup?.state ?? null,
    pickup_on: pickup ? stopDay(pickup) : null,
    delivery_city: delivery?.city ?? null,
    delivery_state: delivery?.state ?? null,
    delivery_on: delivery ? stopDay(delivery) : null,
    total_cents: lines.reduce((sum, l) => sum + l.amount_cents, 0),
    payment_terms_days: terms,
    issued_on: input.issuedOn,
    due_on: dueOn(input.issuedOn, terms),
    carrier_name: input.room.name,
    carrier_details: input.room.carrier_details,
    remit_to: input.room.remit_to,
    invoice_footer: input.room.invoice_footer,
    lines,
  };
}
