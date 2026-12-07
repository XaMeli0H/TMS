import "server-only";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { getSessionContext } from "@/lib/auth/session";
import { isPlatformView } from "@/lib/shell/nav";
import { unreadCount } from "@/lib/notifications/inbox";
import { timezoneMenuModel } from "@/lib/shell/timezone";
import { BellLink } from "@/components/notifications/bell";
import { TimezoneMenu } from "./timezone-menu";

const TONE = { bad: "text-bad", warn: "text-warn" } as const;

/**
 * The mockup's `.top`, rendered by each page: title, optional KPIs, main action
 * at the right. There is no search box until search exists (B4: a disabled
 * control that does nothing is not shown). A platform admin inside a room he
 * does not belong to sees the neutral "Platform admin view" pill next to the
 * title (isPlatformView); the session is the request's cached one. At the
 * right edge, the zone control (TimezoneMenu): the zone event times are shown
 * in, switched in two clicks.
 *
 * `phoneRow` (opt-in, phone only): a full-width row under the bar, for what does not fit beside the
 * title on a phone (a page's section switch, which the page then hides from `action` with
 * `max-md:hidden`). Nothing of it is drawn from 768px up.
 */
export async function TopBar({
  title,
  kpis,
  action,
  phoneRow,
}: {
  title: string;
  kpis?: { label: string; value: string; tone?: "bad" | "warn" }[];
  action?: ReactNode;
  phoneRow?: ReactNode;
}) {
  const session = await getSessionContext();
  const unread = session?.organization ? await bellCount(session.organization.id) : null;
  // Phone (docs/mobile.md): the title truncates, the KPIs move to a strip of their own under it, the
  // action and the zone stay at the right; clear of the notch. On a desktop the wrappers are
  // display:contents and the bar is as it was.
  return (
    <header data-topbar="" className="flex h-[52px] flex-none items-center gap-6 border-b border-line px-[18px] max-md:h-auto max-md:min-h-[52px] max-md:flex-wrap max-md:gap-x-2 max-md:gap-y-0 max-md:px-4 max-md:pt-safe">
      <div className="flex items-center gap-2.5 max-md:min-w-0 max-md:flex-1">
        <h1 className="m-0 whitespace-nowrap text-[17px] font-[650] tracking-[-.015em] max-md:truncate">{title}</h1>
        {session && isPlatformView(session) ? (
          <span className="contents max-md:block max-md:min-w-0 max-md:truncate">
            <Pill tone="neutral">
              <span className="max-md:hidden">Platform admin view</span>
              <span className="md:hidden">Admin view</span>
            </Pill>
          </span>
        ) : null}
      </div>
      {kpis?.length ? (
        <div className="contents max-md:order-last max-md:flex max-md:w-full max-md:gap-5 max-md:overflow-x-auto max-md:pb-2 max-md:[scrollbar-width:none]">
          {kpis.map((k) => (
            <div key={k.label} className="flex flex-col whitespace-nowrap leading-[1.15]">
              <small className="text-label uppercase tracking-[.06em] text-muted">{k.label}</small>
              <b className={cx("num text-[14px] font-[650]", k.tone && TONE[k.tone])}>{k.value}</b>
            </div>
          ))}
        </div>
      ) : null}
      {action || session ? (
        <div className="ml-auto flex items-center gap-3 max-md:gap-1">
          {action}
          {unread !== null ? <BellLink count={unread} /> : null}
          {session ? <TimezoneMenu model={timezoneMenuModel(session.profile.timezone, session.timezone)} /> : null}
        </div>
      ) : null}
      {phoneRow ? <div className="hidden max-md:order-last max-md:flex max-md:w-full max-md:pb-2">{phoneRow}</div> : null}
    </header>
  );
}

/** The bell's number; a failed count shows the bell without one rather than taking the page down. */
async function bellCount(org: string): Promise<number> {
  try {
    return await unreadCount(org);
  } catch (e) {
    console.error("[shell] notice count failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}

/**
 * The top bar's "New …" link (a list's create action): the full label on a desktop; on a phone a plus
 * and the short label ("New"), with the full label as its name. Use it for every list's create action.
 */
export function NewRecordLink({ href, label, short = "New" }: { href: string; label: string; short?: string }) {
  return (
    <Link href={href} aria-label={label} className={buttonClass("primary", "md", "max-md:gap-1 max-md:px-3")}>
      <Icon name="plus" className="md:hidden" />
      <span className="max-md:hidden">{label}</span>
      <span className="md:hidden">{short}</span>
    </Link>
  );
}
