import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";

export interface HistoryItem {
  id: string;
  /** "Truck 1041" on a driver's panel, the driver's name on a unit's panel. */
  title: ReactNode;
  /** The title's whole text, the tooltip when it is cut ("Truck 1041ABCDEFGHIJ"). */
  full?: string | null;
  /** periodLabel(): "Mar 3, 2026 – Nov 2, 2026". */
  period: string;
  note: string | null;
}

/** "Equipment history" / "Driver history": closed assignments, newest first. */
export function AssignmentHistory({ title, items, more }: { title: string; items: HistoryItem[]; more: boolean }) {
  return (
    <DetailSection title={title}>
      {items.length === 0 ? (
        <p className="m-0 text-muted">No earlier assignments.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {items.map((i) => (
            <li key={i.id} className="flex flex-col">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate" title={i.full ?? undefined}>
                  {i.title}
                </span>
                <span className="num whitespace-nowrap text-text2">{i.period}</span>
              </span>
              {i.note ? <span className="break-words text-secondary text-muted">{i.note}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {more ? <p className="m-0 mt-1.5 text-secondary text-muted">Older assignments are not shown.</p> : null}
    </DetailSection>
  );
}
