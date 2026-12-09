"use client";

import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { cx } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icon";

/** The swap waits this long, so a page that comes at once shows no flicker; the bar's animation carries the same delay. */
const SWAP = "transition-opacity delay-100 duration-150";

/**
 * A menu item's icon, and the sign that its page is on the way. The app's pages are rendered on
 * the server at each visit, so a click waits for the server before anything changes; from the
 * click until the page is here (useLinkStatus) the icon gives way to a spinner in the same slot,
 * a thin bar creeps along the top of the window, and the wrapper carries `data-pending`, which
 * the item's own classes read (`has-[[data-pending]]`) to take the selected look.
 *
 * A page that answers with a redirect (a guard sending the visitor away) ends the sign at the
 * redirect: the second leg is the router's own navigation, with no link behind it. With reduced
 * motion the bar is left out (standing still it would read as a finished line) and the spinner
 * does not turn.
 *
 * Only inside a menu `<Link>` (sidebar, tab bar, Menu page): the hook reads the link above it.
 * Decorative: no text and hidden from assistive technology, so the link's name stays its label.
 * `className` sizes and colours the slot (16px unless it says otherwise).
 */
export function NavIcon({ name, className }: { name: IconName; className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span data-pending={pending || undefined} className={cx("relative inline-flex flex-none", className ?? "size-[16px]")}>
      <Icon name={name} className={cx("size-full", pending && `opacity-0 ${SWAP}`)} />
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
        focusable="false"
        className={cx("absolute inset-0 size-full", pending ? `animate-spin opacity-100 motion-reduce:animate-none ${SWAP}` : "opacity-0")}
      >
        <circle cx="8" cy="8" r="6" opacity=".25" />
        <path d="M14 8a6 6 0 0 0-6-6" />
      </svg>
      {pending
        ? createPortal(
            // On <body>, so no menu's own box clips it; the theme tokens are set on <html>.
            <span
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top,0px)] z-50 h-0.5 origin-left bg-selbar motion-safe:animate-[nav-progress_10s_linear_100ms_both] motion-reduce:hidden"
            />,
            document.body,
          )
        : null}
    </span>
  );
}
