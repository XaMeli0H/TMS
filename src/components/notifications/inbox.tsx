"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { markAllNotificationsRead, markNotificationsRead } from "@/lib/actions/notifications";

export type InboxItem = { id: string; kindLabel: string; title: string; body: string; due: string; unread: boolean; resolved: boolean };

/** "Needs attention": the rows the server listed, each opening through /notifications/<id>. */
export function InboxList({ items }: { items: InboxItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<{ ok: boolean }>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : "Could not mark read. Try again.");
      router.refresh();
    });

  if (items.length === 0) return <p className="m-0 px-[18px] py-6 text-muted">Nothing needs attention</p>;
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-end gap-3 px-[18px] py-2">
        {error ? (
          <span role="alert" className="text-bad">
            {error}
          </span>
        ) : null}
        <Button variant="secondary" size="sm" disabled={pending || !items.some((i) => i.unread)} onClick={() => run(() => markAllNotificationsRead())}>
          Mark all read
        </Button>
      </div>
      <ul className="m-0 list-none border-t border-line p-0">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3 border-b border-line2 px-[18px] py-2.5 max-md:px-4">
            <span aria-hidden="true" className={cx("mt-1.5 size-2 flex-none rounded-full", i.unread ? "bg-d-blue" : "bg-transparent")} />
            {/* A plain anchor, never <Link>: /notifications/<id> marks the row read, and a prefetch must not. */}
            <a href={`/notifications/${i.id}`} className={cx("flex min-w-0 flex-1 flex-col gap-0.5 hover:underline", i.resolved && "text-muted")}>
              <span className="text-label uppercase tracking-[.06em] text-muted">{i.kindLabel}</span>
              <span className={cx(i.unread && "font-[650]")}>{i.title}</span>
              {i.body ? <span className="text-text2">{i.body}</span> : null}
              <span className="num text-muted">{i.resolved ? `${i.due} · Done` : i.due}</span>
            </a>
            {i.unread ? (
              <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => markNotificationsRead([i.id]))}>
                Mark read
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
