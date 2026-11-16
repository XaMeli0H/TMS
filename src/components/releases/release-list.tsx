import { formatDate } from "@/lib/format/datetime";
import type { Release } from "@/lib/releases/notes";

/** Releases, newest first: the day, the title and one bullet per change. Used by the What's new dialog and Settings › Profile. */
export function ReleaseList({ releases }: { releases: readonly Release[] }) {
  return (
    <div className="flex flex-col gap-4">
      {releases.map((r) => (
        <article key={r.id} className="flex flex-col gap-1.5">
          <div className="flex flex-col">
            <time dateTime={r.date} className="text-secondary text-muted">
              {formatDate(r.date)}
            </time>
            <h3 className="m-0 text-base font-semibold">
              {r.title}
            </h3>
          </div>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
            {r.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );
}
