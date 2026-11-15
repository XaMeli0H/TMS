"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { safeNextPath } from "@/lib/auth/safe-next";
import { errorMessage } from "@/lib/errors/messages";
import { withParams } from "@/lib/shell/params";
import { isEditable } from "./menu";

/**
 * The mockup's `.detail`: the 320px card of the selected record on the right.
 * It opens from the URL (`?id=…`); closing (the × link or Esc) navigates to
 * `closeHref`, built with withParams(pathname, searchParams, { id: null }).
 * Focus moves to the heading when it opens; key the panel by the record id so
 * that switching records counts as opening.
 */
export function DetailPanel({ title, closeHref, children, footer }: { title: ReactNode; closeHref: string; children: ReactNode; footer?: ReactNode }) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // An off-site closeHref is a programming error: close to this page without the record.
  const href = safeNextPath(closeHref, "") || withParams(pathname, new URLSearchParams(searchParams.toString()), { id: null });

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      // Esc in a field clears or cancels the field, not the panel.
      if (isEditable(e.target)) return;
      // A dialog or an open menu handles its own Esc.
      if (document.querySelector("dialog[open], details[open]")) return;
      router.push(href);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, href]);

  return (
    <aside aria-labelledby={titleId} className="flex w-[320px] min-h-0 flex-none flex-col gap-[13px] overflow-y-auto border-l border-line px-4 py-3.5">
      <div className="flex items-center gap-2.5">
        <h2 ref={heading} id={titleId} tabIndex={-1} className="m-0 flex min-w-0 flex-1 items-center gap-2.5 text-[16px] font-[650] focus:outline-none">
          {title}
        </h2>
        <Link href={href} aria-label="Close" className="inline-flex flex-none rounded-small p-1 text-muted hover:bg-hover hover:text-text">
          <Icon name="x" />
        </Link>
      </div>
      {children}
      {footer ? <div className="mt-auto flex gap-2 [&>*]:flex-1">{footer}</div> : null}
    </aside>
  );
}

/**
 * The panel for an `?id=` that names nothing this user may see: a record that
 * is gone, a mistyped id, or another room's record typed in by hand. It says
 * "not found" in every case (never which), and shows no data.
 */
export function MissingRecordPanel({ closeHref }: { closeHref: string }) {
  return (
    <DetailPanel title="Not found" closeHref={closeHref}>
      <p className="m-0 text-text2">{errorMessage("not_found")}</p>
    </DetailPanel>
  );
}
