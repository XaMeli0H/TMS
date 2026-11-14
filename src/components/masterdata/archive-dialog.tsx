"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { errorMessage } from "@/lib/errors/messages";

/**
 * The confirmation of Archive (`archive=1`). With a `refusal` (the record is
 * on an active load) it explains and offers only Close. Archive runs the
 * entity's action; on success the dialog closes onto the archived record.
 * A refusal the action finds by itself (the record went onto a load after the
 * dialog opened) refreshes the page, which then names the load.
 */
export function ArchiveDialog({
  id,
  title,
  consequence,
  refusal,
  action,
  closeHref,
}: {
  id: string;
  title: string;
  consequence: string;
  refusal: string | null;
  action: (id: string, archived: boolean) => Promise<void>;
  closeHref: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = () => {
    setError(null);
    start(async () => {
      try {
        await action(id, true);
        router.replace(closeHref, { scroll: false });
      } catch (e) {
        unstable_rethrow(e);
        const code = errorCode(e);
        setError(errorMessage(code));
        if (code.endsWith("_on_active_load")) router.refresh();
      }
    });
  };
  return (
    <Dialog open title={title} closeHref={closeHref}>
      <div className="flex flex-col gap-4">
        {refusal ? (
          <p role="alert" className="m-0 font-semibold text-bad">
            {refusal}
          </p>
        ) : (
          <p className="m-0 text-text2">{consequence}</p>
        )}
        {error && !refusal ? (
          <p role="alert" className="m-0 rounded-control border border-line bg-pill-bg px-3 py-2 font-semibold text-pill-fg">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            {refusal ? "Close" : "Cancel"}
          </Link>
          {refusal ? null : (
            <Button variant="danger" onClick={run} disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Archiving" /> : null}
              Archive
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
