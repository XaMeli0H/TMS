"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { PANEL_IN } from "@/components/ui/motion";
import { safeNextPath } from "@/lib/auth/safe-next";
import { errorMessage } from "@/lib/errors/messages";
import { withParams } from "@/lib/shell/params";
import { isEditable } from "./menu";
import { shellWasReady } from "./shell-history";

/**
 * The mockup's `.detail`: the 320px card of the selected record on the right.
 * It opens from the URL (`?id=…`); closing (the × link or Esc) navigates to
 * `closeHref`, built with withParams(pathname, searchParams, { id: null }).
 * Focus moves to the heading when it opens; key the panel by the record id so
 * that switching records counts as opening.
 *
 * On a phone (docs/mobile.md) the panel is a full-screen view over the page (the top bar and the
 * list are hidden behind it): a sticky header with a Back arrow in place of the ×, and the footer's
 * actions sticky at the bottom. Back returns to where the person came from (history) when the
 * record was opened inside the app, else to `closeHref`; the browser's Back closes it as before.
 * `phone="sheet"` (the live map's unit card): on a phone a bottom sheet over the lower part of the
 * screen instead, so the map above stays in view; its × closes it, and the top bar stays.
 */
export function DetailPanel({
  title,
  closeHref,
  children,
  footer,
  phone = "full",
}: {
  title: ReactNode;
  closeHref: string;
  children: ReactNode;
  footer?: ReactNode;
  phone?: "full" | "sheet";
}) {
  const sheet = phone === "sheet";
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // An off-site closeHref is a programming error: close to this page without the record.
  const href = safeNextPath(closeHref, "") || withParams(pathname, new URLSearchParams(searchParams.toString()), { id: null });

  // Opened by a navigation inside the app (not by the first load of this URL): Back is history's back.
  const openedInApp = useRef(false);
  useEffect(() => {
    openedInApp.current = shellWasReady();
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
    <aside
      aria-labelledby={titleId}
      // A sheet is not a full-screen view: the page's top bar and list stay (globals.css).
      data-detail-view={sheet ? undefined : ""}
      data-detail-sheet={sheet ? "" : undefined}
      className={cx(
        "flex w-[320px] min-h-0 flex-none flex-col gap-[13px] overflow-y-auto border-l border-line px-4 py-3.5 max-md:absolute max-md:w-auto max-md:overscroll-contain max-md:border-l-0 max-md:bg-bg max-md:pt-0 max-md:pb-4",
        PANEL_IN,
        sheet ? "max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:h-[45%] max-md:rounded-t-[14px] max-md:border-t max-md:shadow-pop" : "max-md:inset-0 max-md:z-20",
      )}
    >
      <div
        className={cx(
          "flex items-center gap-2.5 max-md:sticky max-md:top-0 max-md:z-10 max-md:-mx-4 max-md:min-h-[52px] max-md:gap-1 max-md:border-b max-md:border-line max-md:bg-bg",
          sheet ? "max-md:pr-1 max-md:pl-4" : "max-md:pt-safe max-md:pr-4 max-md:pl-1",
        )}
      >
        {sheet ? null : (
          <Link
            href={href}
            aria-label="Back"
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !openedInApp.current) return;
              e.preventDefault();
              router.back();
            }}
            className="inline-flex size-11 flex-none items-center justify-center rounded-small text-text2 active:bg-hover md:hidden"
          >
            <Icon name="arrow-left" className="size-5" />
          </Link>
        )}
        <h2 ref={heading} id={titleId} tabIndex={-1} className="m-0 flex min-w-0 flex-1 items-center gap-2.5 text-[16px] font-[650] focus:outline-none">
          {title}
        </h2>
        <Link
          href={href}
          aria-label="Close"
          scroll={sheet ? false : undefined}
          className={cx("inline-flex flex-none rounded-small p-1 text-muted hover:bg-hover hover:text-text", sheet ? "max-md:size-11 max-md:items-center max-md:justify-center" : "max-md:hidden")}
        >
          <Icon name="x" />
        </Link>
      </div>
      {children}
      {footer ? (
        <div className="mt-auto flex gap-2 [&>*]:flex-1 max-md:sticky max-md:-bottom-4 max-md:z-10 max-md:-mx-4 max-md:-mb-4 max-md:border-t max-md:border-line max-md:bg-bg max-md:px-4 max-md:py-2.5">{footer}</div>
      ) : null}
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
