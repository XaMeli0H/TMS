import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { todayIn } from "@/lib/format/datetime";
import type { LoadDetail } from "@/lib/loads/types";
import { loadWarnings, type LoadWarning } from "@/lib/loads/warnings";

/** The sentence with each other load's number as a link to it (`/loads?id=`). */
function line(w: LoadWarning): ReactNode {
  if (!w.links?.length) return w.text;
  const parts: ReactNode[] = [];
  let rest = w.text;
  for (const l of w.links) {
    const at = rest.indexOf(l.number);
    if (at < 0) continue;
    parts.push(rest.slice(0, at));
    parts.push(
      <Link key={l.id} href={`/loads?id=${l.id}`} scroll={false} className="underline underline-offset-2">
        {l.number}
      </Link>,
    );
    rest = rest.slice(at + l.number.length);
  }
  parts.push(rest);
  return <>{parts}</>;
}

/**
 * The load card's warnings block (fix wave D): under the header, while the
 * load is booked, assigned or under way; nothing when there are none. Shown
 * to everyone who can open the card. `tz` is the room's zone ("today").
 * `chained`: loads queued with this one on its truck (no "is also on" line).
 */
export function LoadWarnings({ detail, tz, chained }: { detail: LoadDetail; tz: string; chained?: readonly string[] }): ReactNode {
  const list = loadWarnings(detail, todayIn(tz), tz, chained);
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
