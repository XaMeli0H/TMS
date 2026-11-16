import Link from "next/link";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Pill } from "@/components/ui/pill";
import { formatDayTime } from "@/lib/format/datetime";
import type { RunListRow } from "@/lib/imports/queries";
import { SECTION_LABELS } from "@/lib/imports/sections";
import { undoOpen } from "@/lib/imports/undo";
import { countsText } from "@/lib/imports/view";
import { UndoButton } from "./undo-button";

const TH = "border-b border-line px-2 py-2 font-normal text-muted first:pl-0";
const TD = "border-b border-line px-2 py-2 align-top first:pl-0";

/** What an undo did, in one line. */
function undoneText(r: RunListRow): string {
  const u = r.undo_result;
  if (!u) return "Undone";
  const parts = [u.archived > 0 ? `${u.archived} archived` : null, u.restored > 0 ? `${u.restored} put back` : null].filter(Boolean);
  const head = `Undone${parts.length > 0 ? `: ${parts.join(", ")}` : ""}`;
  const kept = u.changed_since.length > 0 ? ` Left as they are (changed since): ${u.changed_since.slice(0, 10).join(", ")}${u.changed_since.length > 10 ? ` and ${u.changed_since.length - 10} more` : ""}.` : "";
  const failed = u.failed.length > 0 ? ` Could not undo: ${u.failed.slice(0, 10).join(", ")}.` : "";
  return `${head}.${kept}${failed}`;
}

/** The History list: who, when, section, file and result of each applied upload, with Undo while it is open. */
export function ImportHistory({ rows, total, page, pageSize, tz, now }: { rows: RunListRow[]; total: number; page: number; pageSize: number; tz: string; now: string }) {
  if (rows.length === 0) return <EmptyState title="No imports yet" body="Applied uploads show here, with Undo for 30 days." />;
  const at = new Date(now);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex max-w-[1100px] flex-col gap-3">
      <table aria-label="Imports" className="w-full border-collapse text-left">
        <thead>
          <tr>
            {["When", "Who", "Section", "File", "Result", ""].map((h) => (
              <th key={h || "actions"} scope="col" className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const section = r.section ?? "trucks";
            return (
              <tr key={r.id} data-run={r.id}>
                <td className={cx(TD, "num whitespace-nowrap")}>{formatDayTime(r.applied_at ?? r.created_at, tz, at)}</td>
                <td className={TD}>{r.created_by_name || <span className="text-muted">—</span>}</td>
                <td className={TD}>{r.section ? SECTION_LABELS[r.section] : "—"}</td>
                <td className={cx(TD, "break-all")}>
                  {r.file_removed_at ? (
                    <span className="text-muted">{r.file_name} (removed after 90 days)</span>
                  ) : (
                    <a className="underline" href={`/import/runs/${r.id}/file`}>
                      {r.file_name}
                    </a>
                  )}
                </td>
                <td className={TD}>
                  <div className="flex flex-col gap-1">
                    <span>{countsText(r.result_counts)}</span>
                    {r.status === "undone" ? (
                      <span className="text-text2">
                        <Pill tone="neutral">Undone</Pill> <span data-undo-result>{undoneText(r)}</span>
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className={cx(TD, "whitespace-nowrap text-right")}>
                  {r.status === "applied" && undoOpen(r.applied_at, at) ? <UndoButton section={section} runId={r.id} fileName={r.file_name} /> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {last > 1 ? (
        <nav aria-label="Pages" className="flex items-center gap-3 text-text2">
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
