import Link from "next/link";
import { cx } from "@/components/ui/cx";

const SECTIONS = [
  { key: "expirations", label: "Expirations", href: "/safety" },
  { key: "accidents", label: "Accidents", href: "/safety/accidents" },
] as const;

/** The two parts of Safety, as links in the top bar: the expirations list and the accident log. */
export function SafetySections({ active }: { active: (typeof SECTIONS)[number]["key"] }) {
  return (
    <nav aria-label="Safety sections" className="inline-flex overflow-hidden rounded-control border border-line bg-raised">
      {SECTIONS.map((s) => (
        <Link
          key={s.key}
          href={s.href}
          aria-current={s.key === active ? "page" : undefined}
          className={cx("px-3 py-1 text-secondary", s.key === active ? "bg-hover font-semibold text-text" : "text-muted hover:text-text")}
        >
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
