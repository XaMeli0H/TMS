"use client";

import { startTransition, useState } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { buttonClass } from "@/components/ui/button";
import { useFormAction } from "@/components/ui/use-form-action";
import { markInvoicesInQboFile, type QboMarkState } from "@/lib/actions/accounting";
import { QBO_LEFT_OUT_TEXT, type QboLeftOutReason } from "@/lib/accounting/qbo";
import { qboExportHref, type AccountingState } from "@/lib/accounting/screen";
import { ROOM_FIELD } from "@/lib/auth/room";
import { errorMessage } from "@/lib/errors/messages";
import type { RefusalOptions } from "@/lib/forms/refusal";

const REFUSAL: RefusalOptions<QboMarkState> = { refused: (code, _form, prev) => ({ error: code, round: (prev.round ?? 0) + 1 }) };

type Done = { part: number; parts: number; after: number; leftOut: { number: string; reason: string }[]; nextPart: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "INV-1:number_too_long,INV-2:void" → the invoices left out, each with its sentence. */
function parseLeftOut(header: string | null): { number: string; reason: string }[] {
  if (!header) return [];
  return header
    .split(",")
    .filter(Boolean)
    .map((p) => {
      const i = p.lastIndexOf(":");
      const reason = p.slice(i + 1) as QboLeftOutReason;
      return { number: p.slice(0, i), reason: QBO_LEFT_OUT_TEXT[reason] ?? reason };
    });
}

function fileName(disposition: string | null): string {
  return /filename="([^"]+)"/.exec(disposition ?? "")?.[1] ?? "quickbooks-invoices.csv";
}

/**
 * Export for QuickBooks (Billed and Paid tabs): downloads the QuickBooks
 * Online invoice file of the tab with its search and filter (the route
 * /accounting/qbo-export), one file of at most 100 invoices at a time, with
 * Next file for the rest. By default only invoices never put into a
 * QuickBooks file go; Include already exported takes them all. For an
 * accounting editor (`canEdit`) the invoices of a downloaded file are then
 * marked (markInvoicesInQboFile), so the next file of the default selection
 * is again file 1 of what is left; a viewer's download marks nothing.
 */
export function QboExport({ state, canEdit }: { state: AccountingState; canEdit: boolean }) {
  const roomId = useRoomId();
  const [includeExported, setIncludeExported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [mark, markAction, marking] = useFormAction<QboMarkState>(markInvoicesInQboFile, {}, REFUSAL);
  const filtered = state.qbo === "new";
  const onlyNew = filtered || !includeExported;

  async function download(part: number) {
    const href = qboExportHref(state, { includeExported, part });
    if (!href) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(href, { cache: "no-store" });
      if (res.status === 404) {
        const leftOut = parseLeftOut(res.headers.get("X-Qbo-Left-Out"));
        setDone(null);
        setProblem(
          leftOut.length > 0
            ? `Nothing can go to QuickBooks: ${leftOut.map((l) => `${l.number}, ${l.reason}`).join("; ")}.`
            : onlyNew
              ? "Nothing to export. Every invoice here is already in a QuickBooks file."
              : "Nothing to export.",
        );
        return;
      }
      if (!res.ok || !(res.headers.get("Content-Type") ?? "").startsWith("text/csv")) {
        setProblem("Could not download the file. Reload the page and try again.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName(res.headers.get("Content-Disposition"));
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      const parts = Number(res.headers.get("X-Qbo-Parts") ?? "1");
      const after = Number(res.headers.get("X-Qbo-Invoices-After") ?? "0");
      const ids = (res.headers.get("X-Qbo-Invoice-Ids") ?? "").split(",").filter(Boolean);
      const marks = canEdit && ids.length > 0;
      // Marked invoices leave a "not exported" selection: what is left starts again at file 1.
      setDone({ part, parts, after, leftOut: parseLeftOut(res.headers.get("X-Qbo-Left-Out")), nextPart: marks && onlyNew ? 1 : part + 1 });
      if (marks) {
        const form = new FormData();
        form.set(ROOM_FIELD, roomId);
        for (const id of ids) form.append("invoice_id", id);
        startTransition(() => markAction(form));
      }
    } catch {
      setProblem("Could not download the file. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5" aria-label="QuickBooks file" role="group">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass("secondary", "sm")} disabled={busy} onClick={() => void download(1)}>
          Export for QuickBooks
        </button>
        {filtered ? null : (
          <label className="inline-flex items-center gap-1.5 text-text2 max-md:min-h-11">
            <input
              type="checkbox"
              checked={includeExported}
              onChange={(e) => {
                setIncludeExported(e.target.checked);
                setDone(null);
              }}
            />
            Include already exported
          </label>
        )}
        {done && marking ? (
          // Until the marks are saved, leaving the page would lose them: the
          // next file would carry the same invoices again.
          <span role="status" className="text-text2">
            Marking the invoices as exported
          </span>
        ) : done && done.after > 0 ? (
          <>
            <span role="status" className="text-text2">
              File {done.part} of {done.parts} downloaded · {plural(done.after, "invoice", "invoices")} left
            </span>
            <button type="button" className={buttonClass("secondary", "sm")} disabled={busy} onClick={() => void download(done.nextPart)}>
              Next file
            </button>
          </>
        ) : done ? (
          <span role="status" className="text-text2">
            {done.parts > 1 ? `File ${done.part} of ${done.parts} downloaded` : "File downloaded"}
          </span>
        ) : null}
      </div>
      <p className="m-0 text-secondary text-muted">
        One file holds up to 100 invoices. In QuickBooks, use Settings, Import data, Invoices. Each customer must exist in QuickBooks with the same name, or turn on
        adding new customers in that import.
      </p>
      {done && done.leftOut.length > 0 ? (
        <p className="m-0 text-secondary text-warn">Left out: {done.leftOut.map((l) => `${l.number}, ${l.reason}`).join("; ")}.</p>
      ) : null}
      {problem ? (
        <p role="alert" className="m-0 text-secondary text-warn">
          {problem}
        </p>
      ) : null}
      {mark.error ? (
        <p role="alert" className="m-0 text-secondary text-warn">
          {errorMessage(mark.error)}
        </p>
      ) : null}
    </div>
  );
}
