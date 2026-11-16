// Seed step 6: invoices (Phase 5). Since migration 0010 a load is billed or
// paid only through an invoice; the demo loads the loads step writes billed
// or paid (scripts/seed-data/loads.ts) get theirs here, so the rule holds for
// the demo data too: billed → one issued invoice, paid → one paid invoice.
//
// Written with the service key, as the loads step writes its loads: the app's
// path (invoice_create, invoice_mark_paid) dates everything today, and these
// loads were billed and paid days ago. The invoice is the snapshot the
// database would have built (buildInvoiceSnapshot, the rule
// scripts/qa-loads-parity.ts compares with invoice_create) from the rows as
// they stand, dated the day of the load's billed event, and paid, in full,
// the day of its paid event, both in the room's zone.
//
// Task 5 adds the rest of a demo accounting room: Demo Carrier's accounting
// settings (fictional carrier lines, Remit to, a footer) and one voided
// invoice on a load that is back in Ready to bill (VOIDED below), so every
// tab of the Accounting screen has something in it.
//
// The twelve weeks of history (scripts/seed-data/history.ts) are in
// LOADS_BY_ROOM too: each of their billed or paid loads gets its invoice the
// same way, after the documents step has filed the three papers the company
// rules ask of an invoice (rate confirmation, BOL, POD, accepted).
//
// Idempotent, and it never overwrites: a load that has any invoice is left as
// it is; a load the screens moved out of billed or paid since is skipped with
// a note. A half-written invoice (lines failed) is removed again. Settings are
// written only when the room has none.
import type { SupabaseClient } from "@supabase/supabase-js";
import { dayIn } from "@/lib/accounting/dates";
import { invoiceNumber } from "@/lib/accounting/number";
import { buildInvoiceSnapshot, type SnapshotInput } from "@/lib/accounting/snapshot";
import type { BillingStatus, PaymentMethod, StopType } from "@/types/database";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import { LOADS_BY_ROOM, type Loads } from "./loads";

/** Fictional payment details, by the order of the paid loads in the data. */
const PAYMENTS: readonly { method: PaymentMethod; reference: (n: string) => string }[] = [
  { method: "ach", reference: (n) => `ACH ${n.replace("-", "")}` },
  { method: "check", reference: (n) => `Check ${10_400 + Number(n.slice(-3))}` },
];

/** Demo Carrier's accounting settings (fictional; the reserved .tms.local domain, a 555 number, placeholder MC and DOT numbers). */
export const DEMO_ACCOUNTING_SETTINGS = {
  carrier_details: "Demo Carrier LLC\n2400 Example Industrial Dr\nJoliet, IL 60431\n(815) 555-0142 · billing@demo.tms.local\nMC 000000 · USDOT 0000000",
  remit_to: "Demo Carrier LLC\nPO Box 4410\nJoliet, IL 60434",
  invoice_footer: "Payment is due by the due date shown above. Please include the invoice number with your payment.\nThank you for your business.",
  default_payment_terms_days: 30,
} as const;

/** A seeded load in Ready to bill whose first invoice was voided (by customer reference), and why. */
export const VOIDED: readonly { room: "demo" | "other"; ref: string; reason: string }[] = [
  { room: "demo", ref: "472905562", reason: "Rate confirmation was revised after delivery. Reissue at the new rate." },
];

/** The day (room zone) the load's billing last moved to `to`, from its history; null when there is no such event. */
async function billingDay(admin: SupabaseClient, organizationId: string, loadId: string, to: BillingStatus, tz: string): Promise<{ day: string; at: string } | null> {
  const rows = must(
    await admin
      .from("load_status_events")
      .select("occurred_at")
      .eq("organization_id", organizationId)
      .eq("load_id", loadId)
      .eq("field", "billing_status")
      .eq("to_status", to)
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
    `billing history of ${loadId}`,
  ) as { occurred_at: string }[];
  return rows.length ? { day: dayIn(rows[0].occurred_at, tz), at: rows[0].occurred_at } : null;
}

type Settings = { default_payment_terms_days: number; carrier_details: string | null; remit_to: string | null; invoice_footer: string | null } | null;

/**
 * What every invoice of a room reads the same: its settings, its name and its
 * customers, read once per run of the step (the history has a few hundred
 * invoices). Nothing here changes while the step runs.
 */
type RoomCache = { settings?: Settings; roomName?: string; customers: Map<string, SnapshotInput["customer"]> };

/** Writes the invoice of one billed or paid load (or, with `voidReason`, the voided invoice of a load in Ready to bill); returns false when it was skipped. */
async function invoiceLoad(
  admin: SupabaseClient,
  organizationId: string,
  tz: string,
  loadId: string,
  paidIndex: number,
  note: (what: string) => void,
  voidReason: string | null = null,
  cache: RoomCache = { customers: new Map() },
): Promise<boolean> {
  const load = must(
    await admin.from("loads").select("id, load_number, customer_ref, customer_id, billing_status, delivered_at").eq("organization_id", organizationId).eq("id", loadId).single(),
    `load ${loadId}`,
  ) as { id: string; load_number: string; customer_ref: string | null; customer_id: string; billing_status: BillingStatus; delivered_at: string | null };
  const expected = voidReason !== null ? load.billing_status === "ready_to_bill" : load.billing_status === "billed" || load.billing_status === "paid";
  if (!expected) {
    note(`skipped the ${voidReason !== null ? "voided " : ""}invoice of ${load.load_number}: its billing is ${load.billing_status} now`);
    return false;
  }
  const have = must(await admin.from("invoices").select("id").eq("organization_id", organizationId).eq("load_id", loadId).limit(1), `invoices of ${load.load_number}`) as { id: string }[];
  if (have.length > 0) return false;

  if (!cache.customers.has(load.customer_id)) {
    cache.customers.set(
      load.customer_id,
      must(
        await admin.from("customers").select("id, name, address_line1, city, state, zip, mc_number, billing_email, payment_terms_days").eq("organization_id", organizationId).eq("id", load.customer_id).single(),
        `customer of ${load.load_number}`,
      ) as SnapshotInput["customer"],
    );
  }
  const customer = cache.customers.get(load.customer_id)!;
  const stops = (
    must(
      await admin.from("load_stops").select("sequence, stop_type, arrived_at, appointment_start, places(city, state, timezone)").eq("organization_id", organizationId).eq("load_id", loadId).order("sequence"),
      `stops of ${load.load_number}`,
    ) as unknown as { sequence: number; stop_type: StopType; arrived_at: string | null; appointment_start: string; places: { city: string; state: string; timezone: string } }[]
  ).map((s) => ({ sequence: s.sequence, stop_type: s.stop_type, arrived_at: s.arrived_at, appointment_start: s.appointment_start, city: s.places.city, state: s.places.state, timezone: s.places.timezone }));
  const charges = must(
    await admin.from("load_charges").select("sequence, kind, description, amount_cents").eq("organization_id", organizationId).eq("load_id", loadId).order("sequence"),
    `charges of ${load.load_number}`,
  ) as SnapshotInput["charges"];
  if (cache.settings === undefined) {
    cache.settings = must(
      await admin.from("accounting_settings").select("default_payment_terms_days, carrier_details, remit_to, invoice_footer").eq("organization_id", organizationId).maybeSingle(),
      "accounting settings",
    ) as Settings;
  }
  const settings = cache.settings;
  cache.roomName ??= (must(await admin.from("organizations").select("name").eq("id", organizationId).single(), "room") as { name: string }).name;
  const roomName = cache.roomName;

  const billed = await billingDay(admin, organizationId, loadId, "billed", tz);
  const issuedOn = billed?.day ?? (load.delivered_at ? dayIn(load.delivered_at, tz) : null);
  if (issuedOn === null) throw new Error(`load ${load.load_number}: billed without a delivery or a billed event`);
  const snapshot = buildInvoiceSnapshot({
    load,
    customer,
    stops,
    charges,
    issuedOn,
    roomDefaultTermsDays: settings?.default_payment_terms_days ?? null,
    room: { name: roomName, carrier_details: settings?.carrier_details ?? null, remit_to: settings?.remit_to ?? null, invoice_footer: settings?.invoice_footer ?? null },
  });
  if (snapshot.total_cents <= 0) throw new Error(`load ${load.load_number}: billed without charges`);
  const { lines, ...columns } = snapshot;

  let payment: Record<string, string | number> = {};
  if (load.billing_status === "paid") {
    const paid = await billingDay(admin, organizationId, loadId, "paid", tz);
    if (!paid) throw new Error(`load ${load.load_number}: paid without a paid event`);
    const p = PAYMENTS[paidIndex % PAYMENTS.length];
    // Never before the invoice date (the table's check).
    const paidOn = paid.day < issuedOn ? issuedOn : paid.day;
    payment = { paid_on: paidOn, paid_cents: snapshot.total_cents, payment_method: p.method, payment_reference: p.reference(load.load_number), paid_at: paid.at };
  }
  // Voided a day after it was issued (never in the future: the seed runs today at the latest).
  const voided =
    voidReason === null ? {} : { voided_at: new Date(Math.min(Date.parse(`${issuedOn}T12:00:00Z`) + 86_400_000, Date.now())).toISOString(), void_reason: voidReason };
  const status = voidReason !== null ? "void" : load.billing_status === "paid" ? "paid" : "issued";
  const invoice = must(
    await admin
      .from("invoices")
      .insert({ organization_id: organizationId, load_id: loadId, sequence: 1, invoice_number: invoiceNumber(load.load_number, 1), status, ...columns, ...payment, ...voided })
      .select("id")
      .single(),
    `invoice of ${load.load_number}`,
  ) as { id: string };
  const written = await admin.from("invoice_lines").insert(lines.map((l) => ({ organization_id: organizationId, invoice_id: invoice.id, ...l })));
  if (written.error) {
    const undo = await admin.from("invoices").delete().eq("organization_id", organizationId).eq("id", invoice.id).select("id");
    const left = undo.error || (undo.data ?? []).length !== 1 ? `; the invoice ${invoice.id} could not be removed` : " (removed again)";
    throw new Error(`invoice lines of ${load.load_number}: ${written.error.message}${left}`);
  }
  return true;
}

/** Demo Carrier's accounting settings, when the room has none yet. */
async function seedSettings(ctx: SeedContext, organizationId: string, name: string): Promise<void> {
  const have = must(await ctx.svc.from("accounting_settings").select("id").eq("organization_id", organizationId).maybeSingle(), `accounting settings of ${name}`);
  if (have) return;
  must(await ctx.svc.from("accounting_settings").insert({ organization_id: organizationId, ...DEMO_ACCOUNTING_SETTINGS }).select("id").single(), `accounting settings of ${name}`);
  ctx.created(`accounting settings in ${name}`);
}

/** Gives every billed or paid seeded load of both rooms its invoice, and the VOIDED loads their voided one. */
export async function seedInvoicesStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  for (const room of DEMO_ROOMS) {
    const { id, name } = foundation.rooms[room.key];
    // Before the invoices: the default terms are part of a snapshot (a customer without terms of its own).
    if (room.key === "demo") await seedSettings(ctx, id, name);
    const billedOrPaid = LOADS_BY_ROOM[room.key].filter((l) => l.target === "delivered" && (l.billing === "billed" || l.billing === "paid"));
    let created = 0;
    let paidIndex = 0;
    const cache: RoomCache = { customers: new Map() };
    const note = (what: string) => console.log(`  ${what} in ${name}`);
    for (const l of billedOrPaid) {
      const seeded = loads[room.key].loads[l.ref];
      if (!seeded) continue; // skipped by the loads step (it said why)
      if (await invoiceLoad(ctx.svc, id, room.timezone, seeded.id, l.billing === "paid" ? paidIndex : 0, note, null, cache)) created++;
      if (l.billing === "paid") paidIndex++;
    }
    for (const v of VOIDED.filter((x) => x.room === room.key)) {
      const seeded = loads[room.key].loads[v.ref];
      if (!seeded) continue;
      if (await invoiceLoad(ctx.svc, id, room.timezone, seeded.id, 0, note, v.reason, cache)) created++;
    }
    if (created > 0) ctx.created(`${created} invoice${created === 1 ? "" : "s"} in ${name}`);
    console.log(`  ${name} invoices: created ${created}`);
  }
}
