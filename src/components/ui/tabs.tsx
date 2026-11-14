import Link from "next/link";
import { cx } from "./cx";

export function Tabs({
  items,
  active,
  label = "Sections",
  className = "px-[18px] pt-1.5",
}: {
  items: { key: string; label: string; href: string; count?: number }[];
  active: string;
  /** Accessible name of the strip; give each strip on a page its own. */
  label?: string;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cx("flex gap-5 border-b border-line", className)}>
      {items.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cx("border-b-2 py-2", on ? "border-text font-semibold text-text" : "border-transparent text-muted hover:text-text")}
          >
            {t.label}
            {t.count !== undefined ? <span className="num ml-1 font-normal text-muted">{t.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
