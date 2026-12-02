import { DetailSection } from "@/components/masterdata/detail-blocks";
import { formatCents } from "@/lib/format/money";
import { PROFIT_LABEL, profitLines } from "@/lib/profit/view";
import type { LoadProfitRow } from "@/types/database";

/** The load's estimated profit (0047): its parts and the result; a dash with the reason when it is not known. */
export function ProfitBlock({ row }: { row: LoadProfitRow }) {
  return (
    <DetailSection title={PROFIT_LABEL}>
      <dl data-testid="load-profit" className="num m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-[5px]">
        {profitLines(row).map((l) => {
          const total = l.label === PROFIT_LABEL;
          const edge = total ? " border-t border-line pt-[5px]" : "";
          return (
            <div key={l.label} className={total ? "contents font-[650] text-text" : "contents"}>
              <dt className={`min-w-0 break-words${total ? "" : " text-text2"}${edge}`}>
                {l.label}
                {l.note ? <span className="font-normal text-muted"> · {l.note}</span> : null}
              </dt>
              <dd className={`m-0 text-right${edge}`}>{l.cents === null ? "—" : formatCents(l.cents)}</dd>
            </div>
          );
        })}
      </dl>
    </DetailSection>
  );
}
