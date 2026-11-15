import type { StopEstimate } from "@/lib/dispatch/eta";
import { bufferLabel } from "@/lib/dispatch/trip";
import { formatMiles } from "@/lib/format/distance";
import type { LoadListGridRow } from "@/lib/loads/list";
import type { LoadColumnExtension } from "./load-columns";

const TONE = { ok: "text-ok", warn: "text-warn", bad: "text-bad font-[650]", idle: "text-muted" } as const;
const dash = <span className="text-muted">—</span>;

/**
 * The loads grid's "ETA buffer" column (Phase 3), after Delivery: the buffer
 * at the current stop toned by risk with "N mi left" under it, "assumed
 * hours" when the driver's clock is unknown, the plain state without live
 * data, "—" for a load without an estimate (not active). CSV: the buffer in
 * signed whole minutes, empty without one.
 */
export function etaExtension(estimates: ReadonlyMap<string, StopEstimate>): LoadColumnExtension {
  return {
    after: "delivery",
    columns: [
      {
        key: "eta",
        header: "ETA buffer",
        width: 98,
        align: "right",
        hideable: true,
        cell: (l: LoadListGridRow) => {
          const e = estimates.get(l.id);
          if (!e) return dash;
          const b = bufferLabel(e);
          const sub = e.state === "estimated" ? `${formatMiles(e.milesLeft)} mi left${b.uncertain ? " · assumed hours" : ""}` : null;
          return (
            <>
              <div className={`num overflow-hidden text-ellipsis ${TONE[b.tone]}`}>{b.text}</div>
              {sub ? <div className="num overflow-hidden text-ellipsis text-secondary text-muted">{sub}</div> : null}
            </>
          );
        },
        csv: (l: LoadListGridRow) => {
          const e = estimates.get(l.id);
          return e?.state === "estimated" ? String(e.bufferMin) : "";
        },
      },
    ],
  };
}
