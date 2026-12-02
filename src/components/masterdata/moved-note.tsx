import Link from "next/link";

/**
 * The note above a list after an edit took the record off the tab on screen
 * (group 2, point 17): "Truck 038 moved to Inactive". The name opens the
 * record on its new tab; Dismiss drops the note.
 */
export function MovedNote({ label, toLabel, href, closeHref }: { label: string; toLabel: string; href: string; closeHref: string }) {
  return (
    <p role="status" className="flex items-center gap-3 border-b border-line bg-raised px-4 py-2 text-sm">
      <span>
        <Link href={href} className="font-medium underline underline-offset-2">
          {label}
        </Link>
        {` moved to ${toLabel}`}
      </span>
      <Link href={closeHref} className="ml-auto text-muted hover:text-text">
        Dismiss
      </Link>
    </p>
  );
}
