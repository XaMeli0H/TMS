import Link from "next/link";
import type { AttentionGroup } from "@/lib/home/attention";

/**
 * The home screen's groups: each a card with its number, its first rows (a row
 * opens the card behind it) and a link to the whole list. Without a group, one
 * quiet line. Server-rendered; nothing here acts.
 */
export function AttentionBoard({
  groups,
}: {
  groups: readonly AttentionGroup[];
}) {
  if (groups.length === 0) {
    return (
      <p role="status" className="m-0 px-[18px] py-6 text-muted max-md:px-4">
        Nothing needs attention right now
      </p>
    );
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] items-start gap-3 p-[18px] max-md:grid-cols-1 max-md:p-4">
      {groups.map((g) => (
        <section
          key={g.key}
          aria-labelledby={`attention-${g.key}`}
          data-attention={g.key}
          className="flex min-w-0 flex-col rounded-lg border border-line bg-panel"
        >
          <header className="flex items-baseline justify-between gap-3 px-3.5 pb-2 pt-3">
            <h2
              id={`attention-${g.key}`}
              className="m-0 text-sm font-[650] text-text"
            >
              {g.title}
            </h2>
            <span
              data-attention-count=""
              className="num flex-none text-[20px] font-[650] leading-none tracking-[-.02em] text-text"
            >
              {g.count}
            </span>
          </header>
          <ul className="m-0 list-none border-t border-line2 p-0">
            {g.rows.map((r) => (
              <li key={r.id} className="border-b border-line2">
                <Link
                  href={r.href}
                  className="flex min-h-11 flex-col justify-center gap-0.5 px-3.5 py-2 hover:bg-hover"
                >
                  <span className="truncate font-[550] text-text">
                    {r.title}
                  </span>
                  {r.detail ? (
                    <span className="truncate text-text2">{r.detail}</span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href={g.allHref}
            className="flex min-h-11 items-center px-3.5 py-2 text-text2 hover:text-text hover:underline"
          >
            {g.count > g.rows.length
              ? `${g.allLabel} · ${g.count - g.rows.length} more`
              : g.allLabel}
          </Link>
        </section>
      ))}
    </div>
  );
}
