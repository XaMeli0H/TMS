import { Pill } from "@/components/ui/pill";
import { formatDate } from "@/lib/format/datetime";
import { daysUntil, expiryTone } from "@/lib/masterdata/expiry";

/** "Mar 4, 2027" with a pill when it is expired or due within 30 days; "—" without a date. `today` is todayIn(room tz). */
export function ExpiryValue({ date, today }: { date: string | null; today: string }) {
  if (!date) return <span className="text-muted">—</span>;
  const tone = expiryTone(date, today);
  const days = daysUntil(date, today);
  const note = tone === "bad" ? "Expired" : tone === "warn" ? (days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`) : null;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {formatDate(date)}
      {note && tone ? <Pill tone={tone}>{note}</Pill> : null}
    </span>
  );
}
