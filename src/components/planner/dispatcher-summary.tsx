import Link from "next/link";
import type { ReactNode } from "react";
import type { DispatcherSummaryRow } from "@/lib/dispatchers/types";
import { withParams } from "@/lib/shell/params";

// The dispatchers' strip above the board (dispatchers Task 7), shown with the
// "All dispatchers" filter: each dispatcher's drivers, those free now, open
// loads and deliveries this week (dispatcher_summary, 0042). A row opens that
// dispatcher's board (?dispatcher=<id>, "none" for the drivers without one).

const CELL = "px-3 py-1.5 text-right num";

export function DispatcherSummary({ rows, pathname, searchParams }: { rows: DispatcherSummaryRow[]; pathname: string; searchParams: Record<string, string | string[] | undefined> }): ReactNode {
  if (rows.length === 0) return null;
  const base = { week: searchParams.week };
  return (
    <section aria-label="Dispatchers" className="overflow-x-auto rounded-[10px] border border-line bg-raised max-md:hidden">
      <table className="w-full border-collapse text-secondary">
        <thead>
          <tr className="border-b border-line2 text-muted">
            <th scope="col" className="px-3 py-1.5 text-left font-semibold">
              Dispatcher
            </th>
            <th scope="col" className={CELL}>
              Drivers
            </th>
            <th scope="col" className={CELL}>
              Available now
            </th>
            <th scope="col" className={CELL}>
              Open loads
            </th>
            <th scope="col" className={CELL}>
              Delivering this week
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const name = r.member_id === null ? "No dispatcher" : (r.name ?? "Unnamed member");
            return (
              <tr key={r.member_id ?? "none"} className="border-b border-line2 last:border-b-0 hover:bg-hover">
                <th scope="row" className="px-3 py-1.5 text-left font-semibold">
                  <Link href={withParams(pathname, base, { dispatcher: r.member_id ?? "none" })} scroll={false} className="text-text underline">
                    {name}
                  </Link>
                </th>
                <td className={CELL}>{r.drivers}</td>
                <td className={CELL}>{r.available_now}</td>
                <td className={CELL}>{r.open_loads}</td>
                <td className={CELL}>{r.delivering_this_week}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
