import Link from "next/link";
import { cx } from "@/components/ui/cx";

const SECTIONS = [
  { key: "expirations", label: "Expirations", href: "/safety" },
  { key: "accidents", label: "Accidents", href: "/safety/accidents" },
] as const;

/**
 * The two parts of Safety, as links in the top bar: the expirations list and the accident log.
 * On a phone the bar has no room for them beside the title: the page passes `phone` to TopBar's
 * `phoneRow` (a full-width switch under the bar, 44px tall) and the bar's copy hides itself there.
 */
export function SafetySections({ active, phone = false }: { active: (typeof SECTIONS)[number]["key"]; phone?: boolean }) {
  return (
    <nav aria-label="Safety sections" className={cx("overflow-hidden rounded-control border border-line bg-raised", phone ? "flex w-full" : "inline-flex max-md:hidden")}>
      {SECTIONS.map((s) => (
        <Link
          key={s.key}
          href={s.href}
          aria-current={s.key === active ? "page" : undefined}
          className={cx(
            phone ? "flex min-h-11 flex-1 items-center justify-center px-3" : "px-3 py-1",
            "text-secondary",
            s.key === active ? "bg-hover font-semibold text-text" : "text-muted hover:text-text",
          )}
        >
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
