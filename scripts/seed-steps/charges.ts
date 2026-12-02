// Seed step: charges, commission and factoring (migration 0047), demo room
// only. One pending detention charge, a commission term for each of two
// dispatchers, and one factored invoice. All fictional. The cancelled load
// with a TONU (SNI-446201) is in scripts/seed-data/loads.ts with its charges.
//
// Written with the service key, idempotent and never overwriting: a load that
// has any pending charge (decided or not), a member with any term, and an
// invoice with a factored mark are left as they are.
import { HISTORY_LOADS } from "../seed-data/history";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import type { Loads } from "./loads";

const PENDING_REF = "RXO-771032";
export const SEED_FACTOR = { name: "Example Factoring Co", feePercent: 3 } as const;
const TERMS = [
  { email: "dispatch@demo.tms.local", percent: 7.5 },
  { email: "owner@demo.tms.local", percent: 5 },
] as const;
const TERMS_FROM = "2026-01-01";

export async function seedChargesStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id: org, name } = foundation.rooms[room.key];

  const load = loads.demo.loads[PENDING_REF];
  if (load) {
    const have = must(await ctx.svc.from("load_pending_charges").select("id").eq("organization_id", org).eq("load_id", load.id).limit(1), `pending charges of ${PENDING_REF}`) as { id: string }[];
    if (have.length === 0) {
      must(
        await ctx.svc.from("load_pending_charges").insert({ organization_id: org, load_id: load.id, kind: "extra_stop", amount_cents: 15_000, description: "Second drop, waiting for the broker" }).select("id").single(),
        `pending charge of ${PENDING_REF}`,
      );
      ctx.created(`pending charge in ${name}`);
    }
  }

  for (const t of TERMS) {
    const memberId = foundation.users[t.email]?.memberId;
    if (!memberId) continue;
    const have = must(await ctx.svc.from("dispatcher_commission_terms").select("id").eq("organization_id", org).eq("member_id", memberId).limit(1), `commission of ${t.email}`) as { id: string }[];
    if (have.length > 0) continue;
    must(await ctx.svc.from("dispatcher_commission_terms").insert({ organization_id: org, member_id: memberId, percent: t.percent, valid_from: TERMS_FROM }).select("id").single(), `commission of ${t.email}`);
    ctx.created(`commission of ${t.email}`);
  }

  // A billed load of the history: no spec touches its invoice.
  const ref = HISTORY_LOADS.demo.find((l) => l.billing === "billed")?.ref;
  const billed = ref ? loads.demo.loads[ref] : undefined;
  if (!billed) return;
  const invoice = must(
    await ctx.svc.from("invoices").select("id, issued_on, total_cents, factored_on").eq("organization_id", org).eq("load_id", billed.id).eq("status", "issued").maybeSingle(),
    `invoice of ${ref}`,
  ) as { id: string; issued_on: string; total_cents: number; factored_on: string | null } | null;
  if (!invoice || invoice.factored_on !== null) return;
  const fee = Math.round((invoice.total_cents * SEED_FACTOR.feePercent) / 100);
  must(
    await ctx.svc
      .from("invoices")
      .update({ factored_on: invoice.issued_on, factor_name: SEED_FACTOR.name, factor_fee_cents: fee, factor_advance_cents: invoice.total_cents - fee })
      .eq("organization_id", org)
      .eq("id", invoice.id)
      .select("id")
      .single(),
    `factored mark of ${ref}`,
  );
  ctx.created(`factored invoice in ${name}`);
}
