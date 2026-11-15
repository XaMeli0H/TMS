import { DetailSection } from "@/components/masterdata/detail-blocks";
import { formatCents } from "@/lib/format/money";
import { CHARGE_KINDS } from "@/lib/loads/model";
import { chargesTotalCents, linehaulCents, loadRatePerMile, rateBasisCents } from "@/lib/loads/money";
import type { LoadCharge } from "@/types/database";

const kindLabel = (k: string) => CHARGE_KINDS.find((c) => c.value === k)?.label ?? k;

/**
 * The "Charges" section (the mockup's `.kv` with its `.tot` row): one row per
 * charge, the total, and the rate per mile on linehaul plus fuel surcharge
 * only. The layout of KeyValues, written out because charges may repeat a
 * kind (KeyValues keys rows by label) and the total has its own rule.
 */
export function LoadCharges({
  charges,
  loadedMi,
  note = null,
}: {
  charges: LoadCharge[];
  loadedMi: number | null;
  /** The one billing line under the charges (billingNote in card.ts), or null. */
  note?: string | null;
}) {
  const linehaul = linehaulCents(charges);
  const rate = loadRatePerMile({ linehaul_cents: linehaul, fuel_surcharge_cents: rateBasisCents(charges) - linehaul, loaded_mi: loadedMi });
  return (
    <DetailSection title="Charges">
      {charges.length === 0 ? (
        <p className="m-0 text-muted">No charges yet.</p>
      ) : (
        <dl className="num m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-[5px]">
          {charges.map((c) => (
            <div key={c.id} className="contents">
              <dt className="min-w-0 break-words text-text2">{c.description ? `${kindLabel(c.kind)} · ${c.description}` : kindLabel(c.kind)}</dt>
              <dd className="m-0 text-right">{formatCents(c.amount_cents)}</dd>
            </div>
          ))}
          <div className="contents font-[650] text-text">
            <dt className="border-t border-line pt-[5px]">Total</dt>
            <dd className="m-0 border-t border-line pt-[5px] text-right">{formatCents(chargesTotalCents(charges))}</dd>
          </div>
          {rate ? (
            <div className="contents">
              <dt className="text-text2">Rate per mile</dt>
              <dd className="m-0 text-right">{rate}</dd>
            </div>
          ) : null}
        </dl>
      )}
      {note ? <p className="m-0 mt-1.5 text-secondary text-muted">{note}</p> : null}
    </DetailSection>
  );
}
