import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";

/**
 * In place of a load dialog the URL names but that cannot open (QA ops,
 * OPS-8): one sentence and Close, which removes the dialog's parameters. A
 * deep link never fails silently; for an id that names no load of this room
 * the sentence is the same whether the load does not exist, is another
 * company's or the id is malformed (load_not_found), so nothing tells them apart.
 */
export function DialogNotice({ title, text, closeHref }: { title: string; text: string; closeHref: string }): ReactNode {
  return (
    <Dialog open title={title} closeHref={closeHref}>
      <div data-dialog-notice className="flex flex-col gap-4">
        <p className="m-0 text-text2">{text}</p>
        <div className={`flex justify-end border-t border-line pt-3 ${DIALOG_FOOTER_PHONE}`}>
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            Close
          </Link>
        </div>
      </div>
    </Dialog>
  );
}
