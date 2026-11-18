import Link from "next/link";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDayTime } from "@/lib/format/datetime";
import type { RunListRow } from "@/lib/imports/queries";
import { SECTION_LABELS } from "@/lib/imports/sections";
import { runUndo } from "@/lib/imports/undo";
import { countsText } from "@/lib/imports/view";
import { UndoButton } from "./undo-button";

const TH = "border-b border-line px-2 py-2 font-normal text-muted first:pl-0";
// Phone (docs/mobile.md): each upload is a card: "Mon 11/16 14:05 · Trucks" with Undo at the end, the file, who, the result.
const TD = "border-b border-line px-2 py-2 align-top first:pl-0 max-md:block max-md:min-w-0 max-md:border-0 max-md:p-0";

const names = (list: string[]) => `${list.slice(0, 10).join(", ")}${list.length > 10 ? ` and ${list.length - 10} more` : ""}`;

/**
 * What an undo did, in one line, under "Undone by …" (so the word is not said
 * twice, FL-16): "1 archived, 1 put back. Left as they are: 1032 (changed
 * since); 1040 (in use now)." Runs undone before 2026-11-17 have no in_use.
 */
export function undoneText(u: RunListRow["undo_result"]): string {
  if (!u) return "";
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const changed = list(u.changed_since);
  const inUse = list(u.in_use);
  const failed = list(u.failed);
  const parts = [u.archived > 0 ? `${u.archived} archived` : null, u.restored > 0 ? `${u.restored} put back` : null].filter(Boolean);
  const head = parts.length > 0 ? `${parts.join(", ")}.` : "Nothing to undo.";
  const left = [changed.length > 0 ? `${names(changed)} (changed since)` : null, inUse.length > 0 ? `${names(inUse)} (in use now)` : null].filter(Boolean);
  const kept = left.length > 0 ? ` Left as they are: ${left.join("; ")}.` : "";
  const notDone = failed.length > 0 ? ` Could not undo: ${names(failed)}.` : "";
  return `${head}${kept}${notDone}`;
}

/** "Undone by Ana Ruiz · Mon 11/16 14:05" (FL-12); without the name on runs undone before names were kept. */
export function undoneByText(r: Pick<RunListRow, "undone_at" | "undo_result">, tz: string, now: Date): string {
  const by = typeof r.undo_result?.by_name === "string" && r.undo_result.by_name.trim() !== "" ? ` by ${r.undo_result.by_name.trim()}` : "";
  return `Undone${by}${r.undone_at ? ` · ${formatDayTime(r.undone_at, tz, now)}` : ""}`;
}

/** The History list: who, when, section, file and result of each applied upload, with Undo while it is open. */
export function ImportHistory({ rows, total, page, pageSize, tz, now }: { rows: RunListRow[]; total: number; page: number; pageSize: number; tz: string; now: string }) {
  if (rows.length === 0) return <EmptyState title="No imports yet" body="Applied uploads show here, with Undo for 30 days." />;
  const at = new Date(now);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex max-w-[1100px] flex-col gap-3">
      <table aria-label="Imports" className="w-full border-collapse text-left max-md:block">
        <thead className="max-md:hidden">
          <tr>
            {["When", "Who", "Section", "File", "Result", ""].map((h) => (
              <th key={h || "actions"} scope="col" className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((r) => {
            const section = r.section ?? "trucks";
            return (
              <tr key={r.id} data-run={r.id} className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2 max-md:gap-y-1 max-md:border-b max-md:border-line2 max-md:py-3">
                <td className={cx(TD, "num whitespace-nowrap max-md:order-1 max-md:font-semibold")}>{formatDayTime(r.applied_at ?? r.apply_started_at ?? r.created_at, tz, at)}</td>
                <td className={cx(TD, "max-md:order-5 max-md:basis-full max-md:text-secondary max-md:text-text2")}>{r.created_by_name || <span className="text-muted">—</span>}</td>
                <td className={cx(TD, "max-md:order-2 max-md:font-semibold")}>
                  <span className="text-muted md:hidden">· </span>
                  {r.section ? SECTION_LABELS[r.section] : "—"}
                </td>
                <td className={cx(TD, "break-all max-md:order-4 max-md:basis-full")}>
                  {r.file_removed_at ? (
                    <span className="text-muted">{r.file_name} (removed after 90 days)</span>
                  ) : (
                    <a className="underline max-md:inline-flex max-md:min-h-11 max-md:items-center" href={`/import/runs/${r.id}/file`}>
                      {r.file_name}
                    </a>
                  )}
                </td>
                <td className={cx(TD, "max-md:order-6 max-md:basis-full max-md:text-secondary")}>
                  <div className="flex flex-col gap-1">
                    {r.status === "applying" ? (
                      <span data-applying>{runUndo(r, at) === "applying" ? "Still writing. Refresh in a minute." : "Stopped before it finished. Undo removes what it wrote."}</span>
                    ) : (
                      <span>{countsText(r.result_counts)}</span>
                    )}
                    {r.status === "undone" ? (
                      <>
                        <span className="font-semibold" data-undone-by>
                          {undoneByText(r, tz, at)}
                        </span>
                        {r.undo_result ? (
                          <span className="text-text2 [overflow-wrap:anywhere]" data-undo-result>
                            {undoneText(r.undo_result)}
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </td>
                <td className={cx(TD, "whitespace-nowrap text-right max-md:order-3 max-md:ml-auto max-md:empty:hidden")}>
                  {runUndo(r, at) === "open" ? <UndoButton section={section} runId={r.id} fileName={r.file_name} /> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {last > 1 ? (
        <nav aria-label="Pages" className="flex items-center gap-3 text-text2 max-md:justify-between max-md:[&>a]:inline-flex max-md:[&>a]:min-h-11 max-md:[&>a]:items-center">
          {page > 1 ? <Link href={`/import/runs?page=${page - 1}`}>Newer</Link> : null}
          <span className="num">
            Page {page} of {last}
          </span>
          {page < last ? <Link href={`/import/runs?page=${page + 1}`}>Older</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}
