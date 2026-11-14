"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { isEditable } from "@/components/shell/menu";

const ROW = "tr[data-row]";

function rowLink(row: HTMLElement): string | null {
  return row.querySelector<HTMLAnchorElement>("a[href]")?.getAttribute("href") ?? null;
}

/**
 * Keyboard and click behaviour of the table body. Every row holds a real link,
 * so nothing here is needed to open a record; this adds the shortcuts:
 * ArrowUp/ArrowDown move focus between rows, Home/End jump to the first/last,
 * Enter on a focused row opens it, and a click on a row's empty space does too.
 * Keys typed in an input, select or menu stay theirs; Esc is the detail panel's.
 */
export function GridKeyboard({ children, className }: { children: ReactNode; className?: string }) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const openId = useSearchParams().get("id");
  const previous = useRef(openId);

  // The detail panel closed (the URL lost `id`): focus goes back to the row that was open, not to <body>.
  useEffect(() => {
    const was = previous.current;
    previous.current = openId;
    if (!was || openId) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("aside")) return;
    const row = [...(root.current?.querySelectorAll<HTMLElement>(ROW) ?? [])].find((r) => r.dataset.rowId === was);
    row?.focus({ preventScroll: true });
  }, [openId]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    if (isEditable(target) || target.closest("details, dialog, button")) return;
    const row = target.closest<HTMLElement>(ROW);
    if (!row) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(ROW)];
    const i = rows.indexOf(row);
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = rows[Math.min(i + 1, rows.length - 1)];
    else if (e.key === "ArrowUp") next = rows[Math.max(i - 1, 0)];
    else if (e.key === "Home") next = rows[0];
    else if (e.key === "End") next = rows.at(-1);
    else if (e.key === "Enter" && target === row) {
      const href = rowLink(row);
      if (href) {
        e.preventDefault();
        router.push(href, { scroll: false });
      }
      return;
    } else return;
    e.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("a, button, input, select, textarea, label")) return;
    if (window.getSelection()?.toString()) return;
    const row = target.closest<HTMLElement>(ROW);
    const href = row ? rowLink(row) : null;
    if (href) router.push(href, { scroll: false });
  };

  return (
    <div ref={root} className={className} onKeyDown={onKeyDown} onClick={onClick}>
      {children}
    </div>
  );
}
