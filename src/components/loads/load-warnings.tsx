import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { todayIn } from "@/lib/format/datetime";
import type { LoadDetail } from "@/lib/loads/types";
import { loadWarnings, type LoadWarning } from "@/lib/loads/warnings";

/** The sentence with the other load's number as a link to it (`/loads?id=`). */
function line(w: LoadWarning): ReactNode {
  if (!w.link) return w.text;
  const at = w.text.indexOf(w.link.number);
  if (at < 0) return w.text;
  return (
    <>
      {w.text.slice(0, at)}
      <Link href={`/loads?id=${w.link.id}`} scroll={false} className="underline underline-offset-2">
        {w.link.number}
      </Link>
      {w.text.slice(at + w.link.number.length)}
    </>
  );
}

/**
 * The load card's warnings block (fix wave D): under the header, while the
 * load is booked, assigned or under way; nothing when there are none. Shown
 * to everyone who can open the card. `tz` is the room's zone ("today").
 */
export function LoadWarnings({ detail, tz }: { detail: LoadDetail; tz: string }): ReactNode {
  const list = loadWarnings(detail, todayIn(tz), tz);
  if (list.length === 0) return null;
  return (
    <ul aria-label="Warnings" className="m-0 flex list-none flex-col gap-1 rounded-control border border-line bg-[color-mix(in_srgb,var(--warn)_7%,var(--bg))] px-3 py-2">
      {list.map((w) => (
        <li key={w.text} className={cx("font-[550]", w.tone === "bad" ? "text-bad" : "text-warn")}>
          {line(w)}
        </li>
      ))}
    </ul>
  );
}
