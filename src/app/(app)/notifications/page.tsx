import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { InboxList } from "@/components/notifications/inbox";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { requireSession } from "@/lib/auth/guards";
import { formatDateTime } from "@/lib/format/datetime";
import { readInbox } from "@/lib/notifications/inbox";
import { NOTIFICATION_KINDS } from "@/lib/notifications/kinds";

export const metadata: Metadata = { title: "Needs attention · TMS" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * "Needs attention": the caller's notices of the active room, 50 a page,
 * newest due first. Open leaves out what is done; All keeps it. Every member
 * may open it; each row is one the caller may still read (notification_inbox).
 */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  if (!s.organization) redirect("/no-room");
  const sp = await searchParams;
  const tab = one(sp.tab) === "all" ? "all" : "open";
  const page = Math.max(1, Math.min(1000, Number.parseInt(one(sp.page) ?? "1", 10) || 1));
  const { rows, hasMore } = await readInbox(s.organization.id, tab, page);
  const href = (t: string, p = 1) => `/notifications?${new URLSearchParams({ ...(t === "all" ? { tab: "all" } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;
  const items = rows.map((r) => ({
    id: r.id,
    kindLabel: NOTIFICATION_KINDS[r.kind]?.label ?? "Notice",
    title: r.title,
    body: r.body,
    due: formatDateTime(r.due_at, s.displayTimezone),
    unread: r.read_at === null && r.resolved_at === null,
    resolved: r.resolved_at !== null,
  }));
  return (
    <>
      <TopBar title="Needs attention" />
      <Tabs
        label="Notices"
        active={tab}
        items={[
          { key: "open", label: "Open", href: href("open") },
          { key: "all", label: "All", href: href("all") },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {one(sp.gone) ? (
          <p role="status" className="m-0 px-[18px] pt-3 text-muted">
            This notice is no longer available
          </p>
        ) : null}
        <InboxList items={items} />
        {page > 1 || hasMore ? (
          <nav aria-label="Pages" className="flex gap-2 px-[18px] py-3">
            {page > 1 ? (
              <Link href={href(tab, page - 1)} className={buttonClass("secondary", "sm")}>
                Newer
              </Link>
            ) : null}
            {hasMore ? (
              <Link href={href(tab, page + 1)} className={buttonClass("secondary", "sm")}>
                Older
              </Link>
            ) : null}
          </nav>
        ) : null}
      </div>
    </>
  );
}
