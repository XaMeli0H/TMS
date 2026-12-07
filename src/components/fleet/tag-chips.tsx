import { cx } from "@/components/ui/cx";
import { TAG_DOT_CLASS, type TagColor } from "@/lib/fleet/tags";

export type TagView = { id: string; name: string; color: TagColor };

/** A truck's tags on the board: a small dot in the tag's colour token and the name. Server-safe, no state. */
export function TagChips({ tags }: { tags: TagView[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-secondary text-text2">
      {tags.map((t) => (
        <span key={t.id} className="inline-flex items-center gap-1">
          <span aria-hidden="true" className={cx("size-2 shrink-0 rounded-full", TAG_DOT_CLASS[t.color])} />
          {t.name}
        </span>
      ))}
    </span>
  );
}
