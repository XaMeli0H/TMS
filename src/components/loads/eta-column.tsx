import type { StopEstimate } from "@/lib/dispatch/eta";
import { bufferLabel, milesLine, queuedText } from "@/lib/dispatch/trip";
import type { LoadListGridRow } from "@/lib/loads/list";
import type { LoadColumnExtension } from "./load-columns";

const TONE = { ok: "text-ok", warn: "text-warn", bad: "text-bad font-[650]", idle: "text-muted" } as const;
const dash = <span className="text-muted">—</span>;

/** "Memphis, TN": the next stop the estimate is about (the load's current stop), or null. */
function stopText(l: LoadListGridRow): string | null {
  return l.current_stop_city ? [l.current_stop_city, l.current_stop_state].filter(Boolean).join(", ") : null;
}

/**
 * The loads grid's "ETA buffer" column (Phase 3), after Delivery: the buffer
 * at the next stop (the current one) toned by risk with "N mi left" under it
 * ("N mi to next stop" once the truck is at the current stop with stops
 * ahead: the next leg, never "0 mi left"; the tooltip names both stops),
 * "assumed hours" when the driver's clock is unknown, the plain state without
 * live data, "Queued after" over "2611-00016" (both muted; tooltip "After
 * 2611-00016": one line would not fit 98 px, R-5) for a load queued behind
 * another load of its truck, "—" for a load without an estimate (not
 * active). The cell's tooltip names the stop ("Next stop: Memphis, TN"). CSV: "ETA buffer (min)" in
 * signed whole minutes and "ETA stop" (city, state), both empty without an
 * estimate of the load's own.
 */
export function etaExtension(estimates: ReadonlyMap<string, StopEstimate>): LoadColumnExtension {
  const buffer = (l: LoadListGridRow) => {
    const e = estimates.get(l.id);
    return e?.state === "estimated" ? String(e.bufferMin) : "";
  };
  const stop = (l: LoadListGridRow) => {
    const e = estimates.get(l.id);
    return e && e.state !== "queued" ? (stopText(l) ?? "") : "";
  };
  return {
    after: "delivery",
    columns: [
      {
        key: "eta",
        header: "ETA buffer",
        width: 98,
        align: "right",
        hideable: true,
        // Phone card: the buffer alone, in its tone, at the end of the third line ("Queued after 2611-00016" when queued).
        phone: "tertiary",
        phoneCell: (l: LoadListGridRow) => {
          const e = estimates.get(l.id);
          if (!e) return null;
          if (e.state === "queued") return <span className="text-muted">{queuedText(e)}</span>;
          const b = bufferLabel(e);
          return <span className={`num ${TONE[b.tone]}`}>{b.text}</span>;
        },
        cell: (l: LoadListGridRow) => {
          const e = estimates.get(l.id);
          if (!e) return dash;
          if (e.state === "queued") {
            return (
              <div title={queuedText(e)}>
                <div className="overflow-hidden text-ellipsis text-muted">Queued after</div>
                <div className="num overflow-hidden text-ellipsis text-secondary text-muted">{e.afterLoadNumber}</div>
              </div>
            );
          }
          const b = bufferLabel(e);
          const miles = milesLine(e, stopText(l), l.current_stop_type);
          const sub = miles ? `${miles.text}${b.uncertain ? " · assumed hours" : ""}` : null;
          return (
            <div title={miles?.title ?? (stopText(l) ? `Next stop: ${stopText(l)}` : undefined)}>
              <div className={`num overflow-hidden text-ellipsis ${TONE[b.tone]}`}>{b.text}</div>
              {sub ? <div className="num overflow-hidden text-ellipsis text-secondary text-muted">{sub}</div> : null}
            </div>
          );
        },
        csv: buffer,
        csvColumns: [
          { header: "ETA buffer (min)", csv: buffer },
          { header: "ETA stop", csv: stop },
        ],
      },
    ],
  };
}
