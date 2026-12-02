"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { saveTableSettings } from "@/lib/actions/table-prefs";
import { PAGE_SIZES, parsePageSize, type PageSize } from "@/lib/grid/query";

/**
 * The pager's "Rows per page" choice (spec 2026-12-01, B3): 50, 100, 150 or All.
 * Saved per user per list, then the list opens on page 1 of `firstPageHref`.
 * A failed save still moves to page 1 with the old size kept by the server.
 */
export function PageSizeSelect({ tableKey, pageSize, firstPageHref }: { tableKey: string; pageSize: PageSize; firstPageHref: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-1.5 max-md:hidden">
      <span>Rows</span>
      <select
        aria-label="Rows per page"
        value={String(pageSize)}
        disabled={pending}
        onChange={(e) => {
          const next = parsePageSize(e.target.value);
          start(async () => {
            await saveTableSettings(tableKey, { pageSize: next }).catch(() => ({ ok: false }));
            router.push(firstPageHref, { scroll: false });
            router.refresh();
          });
        }}
        className="rounded-small border border-line bg-raised px-1 py-0.5 text-text2"
      >
        {PAGE_SIZES.map((n) => (
          <option key={n} value={String(n)}>
            {n}
          </option>
        ))}
        <option value="all">All</option>
      </select>
    </label>
  );
}
