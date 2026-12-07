import Link from "next/link";
import { Icon } from "@/components/ui/icon";

/** The badge text: nothing at 0, "99+" over 99. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/** The top bar's bell: the active room's unread notices, linking to "Needs attention". */
export function BellLink({ count }: { count: number }) {
  const text = badgeText(count);
  return (
    <Link
      href="/notifications"
      aria-label={text === null ? "Notifications" : `Notifications, ${count} unread`}
      className="relative inline-flex size-8 items-center justify-center rounded-control text-text2 hover:bg-hover hover:text-text max-md:size-11"
    >
      <Icon name="bell" />
      {text === null ? null : (
        <span
          data-testid="bell-badge"
          className="num absolute -top-0.5 -right-1 min-w-4 rounded-full bg-bad px-1 text-center text-[10px] font-[650] leading-4 text-bg"
        >
          {text}
        </span>
      )}
    </Link>
  );
}
