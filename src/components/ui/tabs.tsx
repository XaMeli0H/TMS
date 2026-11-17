import Link from "next/link";
import { cx } from "./cx";
import { TabsScroll } from "./tabs-scroll";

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
    // One line at every width (QA ops, OPS-9): the strip scrolls sideways rather than wrap a label.
    // Phone (docs/mobile.md): 44px tall tabs, 16px side gutter; the current tab is scrolled into view.
    <nav aria-label={label} className={cx("flex gap-5 overflow-x-auto whitespace-nowrap border-b border-line [scrollbar-width:none]", className, "max-md:gap-4 max-md:px-4 max-md:pt-0 max-md:overscroll-x-contain")}>
      {items.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cx("shrink-0 border-b-2 py-2 max-md:py-3", on ? "border-text font-semibold text-text" : "border-transparent text-muted hover:text-text")}
          >
            {t.label}
            {t.count !== undefined ? <span className="num ml-1 font-normal text-muted">{t.count}</span> : null}
          </Link>
        );
      })}
      <TabsScroll active={active} />
    </nav>
  );
}
