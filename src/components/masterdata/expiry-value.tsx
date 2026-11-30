import type { ReactNode } from "react";
import { Pill } from "@/components/ui/pill";
import { formatDate } from "@/lib/format/datetime";
import { daysUntil, expiryTone } from "@/lib/masterdata/expiry";

/** "Mar 4, 2027" with a pill when it is expired or due within 30 days; "—" without a date. `today` is todayIn(room tz). */
function expiryNote(date: string, today: string): { tone: "bad" | "warn" | null; note: string | null } {
  const tone = expiryTone(date, today);
  const days = daysUntil(date, today);
  return { tone, note: tone === "bad" ? "Expired" : tone === "warn" ? (days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`) : null };
}

/** What a registration that does not expire (0032, registration_no_expiry) shows instead of a date. */
export const NO_EXPIRY_TEXT = "No expiration";

/** `noExpiry`: the date is empty on purpose (a permanent registration), so it says so instead of "—". */
export function ExpiryValue({ date, today, noExpiry = false }: { date: string | null; today: string; noExpiry?: boolean }) {
  if (!date && noExpiry) return <span className="whitespace-nowrap text-text2">{NO_EXPIRY_TEXT}</span>;
  if (!date) return <span className="text-muted">—</span>;
  const { tone, note } = expiryNote(date, today);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {formatDate(date)}
      {note && tone ? <Pill tone={tone}>{note}</Pill> : null}
    </span>
  );
}

/**
 * A phone card's line for a date that needs attention (docs/mobile.md): "Inspection" with its pill
 * ("Expired", "In 18 days"); null when the date is fine or missing, so the card leaves it out.
 */
export function expiryAlert(label: string, date: string | null, today: string): ReactNode {
  if (!date) return null;
  const { tone, note } = expiryNote(date, today);
  if (!tone || !note) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <Pill tone={tone}>{note}</Pill>
    </span>
  );
}
